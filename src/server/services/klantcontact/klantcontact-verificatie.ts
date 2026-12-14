import crypto from 'node:crypto';

import { HttpStatusCode } from 'axios';

import {
  apiErrorResult,
  apiSuccessResult,
  type ApiResponse,
} from '../../../universal/helpers/api.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import { logger } from '../../logging.ts';
import type { NotifyClient } from '../notifynl/notifynl-client.ts';

// Verificatie van een telefoonnummer of e-mailadres met een code die de BFF zelf maakt en met NotifyNL per sms of
// e-mail verstuurt.
// De code is een HMAC van de gebruiker, het nummer en een tijdvenster, dus er wordt geen code opgeslagen en er is
// geen database nodig. Alleen het aantal pogingen wordt in het geheugen van deze server bijgehouden.

// Een code is minimaal 5 en maximaal 10 minuten geldig: de code van het huidige en van het vorige venster telt.
const VENSTER_MS = 5 * 60 * 1000;
const MAX_FOUTE_POGINGEN = 5;
const BLOKKADE_MS = 15 * 60 * 1000;
const MAX_CODES_PER_UUR = 3;
const UUR_MS = 60 * 60 * 1000;

export type VerificatieKanaal = 'sms' | 'email';

// Het adres is een telefoonnummer (E.164) of een e-mailadres. Zonder kanaal gaat de code per sms.
export type VerificatieDienst = {
  stuurCode: (
    authProfileAndToken: AuthProfileAndToken,
    adres: string,
    kanaal?: VerificatieKanaal
  ) => Promise<ApiResponse<null>>;
  controleerCode: (
    authProfileAndToken: AuthProfileAndToken,
    adres: string,
    code: string
  ) => ApiResponse<{ verified: boolean }>;
};

type PogingenStand = { fouten: number; geblokkeerdTot: number };

// Een e-mailadres is niet hoofdlettergevoelig: Mokum@example.org en mokum@example.org krijgen dezelfde code.
function getSleutel(
  authProfileAndToken: AuthProfileAndToken,
  adres: string
): string {
  return `${authProfileAndToken.profile.id}:${adres.trim().toLowerCase()}`;
}

// 6 cijfers uit een HMAC. Dezelfde gebruiker, hetzelfde nummer en hetzelfde venster geven dezelfde code.
export function maakVerificatieCode(
  secret: string,
  sleutel: string,
  venster: number
): string {
  const hash = crypto
    .createHmac('sha256', secret)
    .update(`${sleutel}:${venster}`)
    .digest();

  return String(hash.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}

function isGelijk(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);

  return (
    bufferA.length === bufferB.length && crypto.timingSafeEqual(bufferA, bufferB)
  );
}

export function notConfiguredResult() {
  return apiErrorResult(
    'Verificatie via NotifyNL is niet geconfigureerd',
    null,
    HttpStatusCode.ServiceUnavailable
  );
}

// Zonder client of geheim is er geen verificatie (fail closed). Het geheim of de code komt nooit in een log of
// foutmelding, en het telefoonnummer of e-mailadres ook niet.
export function createVerificatieDienst({
  notifyClient,
  secret,
  now = () => Date.now(),
}: {
  notifyClient?: NotifyClient;
  secret?: string;
  now?: () => number;
}): VerificatieDienst | null {
  if (!notifyClient || !secret) {
    return null;
  }

  // In het geheugen van deze server. Met meerdere instanties telt elke instantie apart, dus de limiet is dan ruimer.
  const pogingen = new Map<string, PogingenStand>();
  const verstuurd = new Map<string, number[]>();

  return {
    async stuurCode(authProfileAndToken, adres, kanaal = 'sms') {
      const sleutel = getSleutel(authProfileAndToken, adres);
      const nu = now();
      const recent = (verstuurd.get(sleutel) ?? []).filter(
        (tijd) => nu - tijd < UUR_MS
      );

      if (recent.length >= MAX_CODES_PER_UUR) {
        verstuurd.set(sleutel, recent);

        return apiErrorResult(
          'Er zijn te veel verificatiecodes aangevraagd. Probeer het over een uur opnieuw',
          null,
          HttpStatusCode.TooManyRequests
        );
      }

      const code = maakVerificatieCode(
        secret,
        sleutel,
        Math.floor(nu / VENSTER_MS)
      );

      try {
        if (kanaal === 'email') {
          await notifyClient.verstuurEmail('verificatieEmail', {
            emailAdres: adres,
            personalisation: { code },
          });
        } else {
          await notifyClient.verstuurSms('verificatieSms', {
            telefoonnummer: adres,
            personalisation: { code },
          });
        }
      } catch (fout) {
        logger.error(
          `Verificatiecode versturen mislukt: ${fout instanceof Error ? fout.message : 'onbekende fout'}`
        );

        return apiErrorResult(
          'Versturen van de verificatiecode is mislukt',
          null,
          HttpStatusCode.BadGateway
        );
      }

      verstuurd.set(sleutel, [...recent, nu]);

      return apiSuccessResult(null);
    },

    controleerCode(authProfileAndToken, adres, code) {
      const sleutel = getSleutel(authProfileAndToken, adres);
      const nu = now();
      const stand = pogingen.get(sleutel) ?? { fouten: 0, geblokkeerdTot: 0 };

      if (stand.geblokkeerdTot > nu) {
        return apiErrorResult(
          'Te veel foute pogingen. Probeer het over 15 minuten opnieuw',
          null,
          HttpStatusCode.TooManyRequests
        );
      }

      const venster = Math.floor(nu / VENSTER_MS);
      const isJuist = [venster, venster - 1].some((v) =>
        isGelijk(maakVerificatieCode(secret, sleutel, v), code.trim())
      );

      if (isJuist) {
        pogingen.delete(sleutel);

        return apiSuccessResult({ verified: true });
      }

      const fouten = stand.geblokkeerdTot > 0 ? 1 : stand.fouten + 1;

      pogingen.set(sleutel, {
        fouten,
        geblokkeerdTot: fouten >= MAX_FOUTE_POGINGEN ? nu + BLOKKADE_MS : 0,
      });

      return apiSuccessResult({ verified: false });
    },
  };
}
