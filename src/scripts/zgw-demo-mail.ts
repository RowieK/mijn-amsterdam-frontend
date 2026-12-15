/**
 * Demo voor de sprint review: verstuurt via NotifyNL een e-mail naar het adres dat de burger in Open Klant voor
 * een zaak heeft gekozen. Zo zie je dat de keuze per zaak bepaalt waar de mail naartoe gaat.
 *
 * Dit bootst één stap van de OMC na. De OMC zelf reageert op een zaakgebeurtenis (een nieuwe status), dit script
 * doet dat niet: het kiest het adres zoals de OMC (eerst het adres van de zaak, dan het standaardadres) en
 * verstuurt zelf het bericht.
 *
 * Gebruik
 * =======
 * pnpm zgw:demo-mail --bsn=<bsn> --zaak=<zaakidentificatie> --dry-run   toont het gekozen adres, verstuurt niets
 * pnpm zgw:demo-mail --bsn=<bsn> --zaak=<zaakidentificatie>             verstuurt de mail
 * pnpm zgw:demo-mail --bsn=… --zaak=… --status="Besluit genomen"        andere tekst voor ((status)) in het sjabloon
 *
 * Instellingen in .env.local: BFF_NOTIFYNL_API_KEY, BFF_NOTIFYNL_TEMPLATE_ID en eventueel BFF_NOTIFYNL_BASE_URL.
 * Het script leest alleen uit Open Klant en wijzigt daar niets. Het adres wordt gemaskeerd getoond.
 * Met een team-sleutel in de proefmodus van NotifyNL gaat de mail alleen naar teamleden en de gastenlijst.
 */
import '../server/helpers/load-env.ts';

import { parseArgs } from 'node:util';

import {
  checkDemoMailInvoer,
  kiesEmailAdresVoorZaak,
} from './zgw-demo-mail-helpers.ts';
import { checkNotifyConfig, verstuurEmail } from './zgw-demo-mail-notifynl.ts';
import {
  foutmelding,
  getAuth,
  maskeerAdres,
  regel,
} from './zgw-script-helpers.ts';
import { createOpenKlantBackend } from '../server/services/klantcontact/klantcontact-openklant.ts';
import {
  featureToggle,
  getAmsterdamKlantcontactConfig,
} from '../server/services/klantcontact/klantcontact-service-config.ts';
import { IS_DEVELOPMENT } from '../universal/config/env.ts';

const STANDAARD_NOTIFY_BASE_URL = 'https://api.notifynl.nl';
const STANDAARD_STATUS = 'In behandeling (demo)';

async function main() {
  const { values: args } = parseArgs({
    options: {
      bsn: { type: 'string' },
      zaak: { type: 'string' },
      status: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });

  if (!IS_DEVELOPMENT) {
    regel('Dit script draait alleen in de ontwikkelomgeving.');
    process.exitCode = 1;
    return;
  }

  // Alleen voor de oude zaakmodus. Voorkom dat de demo een oude zaakkeuze gebruikt.
  if (!featureToggle.zaakvoorkeuren) {
    regel('De demo voor individuele zaakvoorkeuren staat uit.');
    process.exitCode = 1;
    return;
  }

  const apiKey = process.env.BFF_NOTIFYNL_API_KEY;
  const templateId = process.env.BFF_NOTIFYNL_TEMPLATE_ID;
  const baseUrl =
    process.env.BFF_NOTIFYNL_BASE_URL || STANDAARD_NOTIFY_BASE_URL;

  const problemen = [
    ...checkDemoMailInvoer(args),
    ...checkNotifyConfig({ apiKey, templateId }),
  ];
  const auth = getAuth({ bsn: args.bsn });

  if (problemen.length || !auth || !args.zaak || !apiKey || !templateId) {
    problemen.forEach((probleem) => regel(`FOUT ${probleem}`));
    process.exitCode = 1;
    return;
  }

  const contactgegevens = await createOpenKlantBackend(
    getAmsterdamKlantcontactConfig()
  ).fetchContactgegevens(auth);

  if (contactgegevens.status !== 'OK') {
    regel(`FOUT Open Klant: ${foutmelding(contactgegevens)}`);
    process.exitCode = 1;
    return;
  }

  const gekozen = kiesEmailAdresVoorZaak(
    contactgegevens.content ?? [],
    args.zaak
  );

  if (!gekozen) {
    regel(
      `FOUT Geen e-mailadres voor ${args.zaak}: geen zaakadres en geen standaardadres in Open Klant`
    );
    process.exitCode = 1;
    return;
  }

  regel(
    `Gekozen adres: ${maskeerAdres(gekozen.adres)} (${
      gekozen.bron === 'zaak' ? 'gekozen voor deze zaak' : 'standaardadres'
    })`
  );

  if (args['dry-run']) {
    regel('Dry-run: er is niets verstuurd.');
    return;
  }

  try {
    const { id } = await verstuurEmail(
      { baseUrl, apiKey, templateId },
      {
        emailAdres: gekozen.adres,
        personalisation: {
          zaak: args.zaak,
          status: args.status ?? STANDAARD_STATUS,
        },
      }
    );

    regel(`OK   verstuurd via NotifyNL (notificatie ${id})`);
  } catch (error) {
    regel(`FOUT NotifyNL: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await main();
}
