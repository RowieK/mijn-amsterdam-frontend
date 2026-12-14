// Gedeeld door de scripts die op de testomgeving in Open Zaak schrijven (zgw:testzaken-aanmaken, zgw:testthemas-aanmaken).
import axios from 'axios';

import { formatApiFout, regel } from './zgw-script-helpers.ts';
import {
  createZgwJwt,
  hasZgwJwtCredentials,
  joinApiUrl,
} from '../server/helpers/zgw-api-helpers.ts';
import type { OpenZaakConfig } from '../server/services/openzaak/openzaak-service-config.ts';
import type {
  OpenZaakPaginatedSource,
  ZaakSource,
} from '../server/services/openzaak/openzaak-types.ts';

export type ConfiguredOpenZaakConfig = Required<OpenZaakConfig>;

export type RoltypeSource = {
  url: string;
  zaaktype: string;
  zaaktypeIdentificatie?: string;
  omschrijving: string;
  omschrijvingGeneriek: string;
};

export type TeMakenZaak = {
  zaaktype: string;
  roltype: RoltypeSource;
  omschrijving: string;
  geldigTot?: string | null;
};

const TIMEOUT_MS = 15_000;
const MAX_PAGINAS = 20;
const ROLTOELICHTING = 'Testpersoon Mijn Amsterdam';

export function isConfigured(
  config: OpenZaakConfig
): config is ConfiguredOpenZaakConfig {
  return (
    !!config.url && !!config.bronorganisatie && hasZgwJwtCredentials(config)
  );
}

export function vandaag(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function openZaakRequest<T>(
  config: ConfiguredOpenZaakConfig,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  { params, data }: { params?: Record<string, unknown>; data?: unknown } = {}
): Promise<T> {
  const response = await axios.request({
    method,
    url,
    params,
    data,
    headers: {
      Authorization: `Bearer ${await createZgwJwt(config)}`,
      Accept: 'application/json',
      'Accept-Crs': 'EPSG:4326',
      // Een nieuwe zaak vraagt om Content-Crs, ook zonder zaakgeometrie.
      ...(data !== undefined && {
        'Content-Type': 'application/json',
        'Content-Crs': 'EPSG:4326',
      }),
    },
    timeout: TIMEOUT_MS,
    validateStatus: () => true,
  });

  if (response.status >= 300) {
    throw new Error(
      `${method} ${new URL(url).pathname}: ${formatApiFout(response.status, response.data)}`
    );
  }

  return response.data as T;
}

// Volgt `next` tot de laatste pagina. `next` is een volledige URL met de filters er al in.
export async function fetchAllePaginas<T>(
  config: ConfiguredOpenZaakConfig,
  url: string,
  params: Record<string, unknown>
): Promise<T[]> {
  const resultaten: T[] = [];
  let pagina = await openZaakRequest<OpenZaakPaginatedSource<T>>(
    config,
    'GET',
    url,
    { params }
  );
  resultaten.push(...pagina.results);

  for (let nummer = 2; pagina.next; nummer++) {
    if (nummer > MAX_PAGINAS) {
      throw new Error(
        `Meer dan ${MAX_PAGINAS} pagina's bij ${new URL(url).pathname}`
      );
    }
    pagina = await openZaakRequest<OpenZaakPaginatedSource<T>>(
      config,
      'GET',
      pagina.next
    );
    resultaten.push(...pagina.results);
  }

  return resultaten;
}

// Per zaak eerst de zaak, dan de rol. Een fout stopt de rest niet: de client kan voor het ene zaaktype wel
// rechten hebben en voor het andere niet. Mislukt de rol, dan staat er een zaak zonder initiator: die ziet
// niemand in Mijn Amsterdam.
export async function maakZakenAan(
  config: ConfiguredOpenZaakConfig,
  { bsn, zaken }: { bsn: string; zaken: TeMakenZaak[] },
  toelichting: string
): Promise<{ aangemaakt: string[]; fouten: string[] }> {
  const aangemaakt: string[] = [];
  const fouten: string[] = [];
  const startdatum = vandaag();

  for (const { zaaktype, roltype, omschrijving } of zaken) {
    let zaak: ZaakSource;

    try {
      zaak = await openZaakRequest<ZaakSource>(
        config,
        'POST',
        joinApiUrl(config.url, 'zaken'),
        {
          data: {
            bronorganisatie: config.bronorganisatie,
            verantwoordelijkeOrganisatie: config.bronorganisatie,
            zaaktype,
            startdatum,
            omschrijving,
            toelichting,
          },
        }
      );
    } catch (error) {
      fouten.push(`${omschrijving}: ${(error as Error).message}`);
      regel(`  x ${omschrijving}`);
      continue;
    }

    try {
      await openZaakRequest(config, 'POST', joinApiUrl(config.url, 'rollen'), {
        data: {
          zaak: zaak.url,
          betrokkeneType: 'natuurlijk_persoon',
          roltype: roltype.url,
          roltoelichting: ROLTOELICHTING,
          betrokkeneIdentificatie: { inpBsn: bsn },
        },
      });
    } catch (error) {
      fouten.push(
        `Zaak ${zaak.identificatie} is aangemaakt, maar zonder initiator. ${(error as Error).message}`
      );
      regel(`  x ${zaak.identificatie}  ${omschrijving}`);
      continue;
    }

    regel(`  + ${zaak.identificatie}  ${omschrijving}`);
    aangemaakt.push(zaak.identificatie);
  }

  return { aangemaakt, fouten };
}
