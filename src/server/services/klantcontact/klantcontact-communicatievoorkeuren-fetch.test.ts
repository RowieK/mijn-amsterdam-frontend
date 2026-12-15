import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProfielserviceBackend } from './klantcontact-backend-types.ts';
import { fetchCommunicatievoorkeuren } from './klantcontact-communicatievoorkeuren.ts';
import type { ContactgegevenSource } from './klantcontact-profieldienst-types.ts';
import {
  featureToggle,
  getAmsterdamKlantcontactConfig,
} from './klantcontact-service-config.ts';
import { getAuthProfileAndToken } from '../../../testing/utils.ts';
import {
  apiErrorResult,
  apiSuccessResult,
} from '../../../universal/helpers/api.ts';

vi.mock('../bag/my-locations.ts', () => ({
  fetchMyLocations: vi.fn(async () => apiSuccessResult([])),
}));

function getBackend(overrides: Partial<ProfielserviceBackend>) {
  return {
    fetchContactgegevens: vi.fn(async () => apiSuccessResult([])),
    fetchDienstverlener: vi.fn(async () => apiSuccessResult(null)),
    fetchZaken: vi.fn(async () => apiSuccessResult([])),
    ...overrides,
  } as unknown as ProfielserviceBackend;
}

describe('fetchCommunicatievoorkeuren', () => {
  it('geeft een fout (geen lege lijst) als het profiel niet opgehaald kan worden', async () => {
    featureToggle.communicatievoorkeuren = true;
    const backend = getBackend({
      fetchContactgegevens: vi.fn(async () =>
        apiErrorResult('Profiel niet beschikbaar', null)
      ),
    });

    const response = await fetchCommunicatievoorkeuren(
      getAuthProfileAndToken(),
      backend
    );

    expect(response.status).toBe('ERROR');
  });

  it('geeft OK en een lege zaakKanaalVoorkeuren-lijst als het profiel leeg is', async () => {
    featureToggle.communicatievoorkeuren = true;

    const response = await fetchCommunicatievoorkeuren(
      getAuthProfileAndToken(),
      getBackend({})
    );

    expect(response.status).toBe('OK');
    expect(response.content?.zaakKanaalVoorkeuren).toEqual([]);
  });

  it('geeft alle e-mailadressen en houdt standaardContactgegevens.Email gelijk aan het eerste', async () => {
    featureToggle.communicatievoorkeuren = true;
    const adres = (
      id: string,
      waarde: string,
      overrides: Partial<ContactgegevenSource> = {}
    ): ContactgegevenSource => ({
      id,
      type: 'Email',
      waarde,
      isGeverifieerd: true,
      isDefault: true,
      createdAt: '2025-01-01T10:00:00Z',
      lastUpdated: '2025-01-01T10:00:00Z',
      scopes: [],
      ...overrides,
    });
    const backend = getBackend({
      fetchContactgegevens: vi.fn(async () =>
        apiSuccessResult([
          adres('1', 'eerste@example.org'),
          adres('2', 'tweede@example.org', {
            lastUpdated: '2025-02-01T10:00:00Z',
          }),
          adres('3', 'nieuw@example.org', { isGeverifieerd: false }),
          adres('4', 'zaak@example.org', { referentie: 'Z-24-1' }),
        ])
      ),
    });

    const response = await fetchCommunicatievoorkeuren(
      getAuthProfileAndToken(),
      backend
    );

    expect(response.content?.emailadressen?.map(({ value }) => value)).toEqual([
      'tweede@example.org',
      'eerste@example.org',
      'nieuw@example.org',
    ]);
    expect(response.content?.standaardContactgegevens?.Email.value).toBe(
      'tweede@example.org'
    );
  });

  describe('zaken', () => {
    const zaak = {
      zaakIdentificatie: 'ZAAK-2026-0000000171',
      omschrijving: 'Melding openbare ruimte',
      zaaktype: {
        identificatie: 'MELDING-OPENBARE-RUIMTE',
        omschrijving: 'Melding openbare ruimte',
      },
    };

    const origineleZaakToggle = featureToggle.zaakvoorkeuren;
    const origineleThemaToggle = featureToggle.themavoorkeuren;

    beforeEach(() => {
      featureToggle.zaakvoorkeuren = true;
    });

    afterEach(() => {
      featureToggle.zaakvoorkeuren = origineleZaakToggle;
      featureToggle.themavoorkeuren = origineleThemaToggle;
    });

    it('geeft de zaken van de backend mee', async () => {
      featureToggle.communicatievoorkeuren = true;

      const response = await fetchCommunicatievoorkeuren(
        getAuthProfileAndToken(),
        getBackend({ fetchZaken: vi.fn(async () => apiSuccessResult([zaak])) })
      );

      expect(response.content?.zaken).toEqual([zaak]);
    });

    it('geeft een lege lijst zaken, maar wel de rest, als de zaken niet opgehaald kunnen worden', async () => {
      featureToggle.communicatievoorkeuren = true;

      const response = await fetchCommunicatievoorkeuren(
        getAuthProfileAndToken(),
        getBackend({
          fetchZaken: vi.fn(async () =>
            apiErrorResult('Open Zaak niet bereikbaar', null)
          ),
        })
      );

      expect(response.status).toBe('OK');
      expect(response.content?.zaken).toEqual([]);
    });

    it('haalt geen zaken op als de zaakvoorkeuren uit staan', async () => {
      featureToggle.communicatievoorkeuren = true;
      featureToggle.zaakvoorkeuren = false;
      const fetchZaken = vi.fn(async () => apiSuccessResult([zaak]));

      const response = await fetchCommunicatievoorkeuren(
        getAuthProfileAndToken(),
        getBackend({ fetchZaken })
      );

      expect(fetchZaken).not.toHaveBeenCalled();
      expect(response.content?.zaken).toEqual([]);
    });

    it('meldt uitval van OpenZaak en behoudt de overige contactgegevens', async () => {
      featureToggle.communicatievoorkeuren = true;
      featureToggle.zaakvoorkeuren = false;
      featureToggle.themavoorkeuren = true;
      const response = await fetchCommunicatievoorkeuren(
        getAuthProfileAndToken(),
        getBackend({
          fetchZaken: vi.fn(async () => apiErrorResult('Onbereikbaar', null)),
        }),
        { ...getAmsterdamKlantcontactConfig(), themaVoorkeurUitOpenZaak: true }
      );
      expect(response.status).toBe('OK');
      expect(response.content?.themasOnvolledig).toBe(true);
      expect(response.content?.standaardContactgegevens).toBeDefined();
      expect(response.content?.themaKeuzeThemaIds).toEqual([]);
    });

    it('geeft één keuze per bekend zaaktype en negeert oude zaakadressen', async () => {
      featureToggle.communicatievoorkeuren = true;
      featureToggle.zaakvoorkeuren = false;
      featureToggle.themavoorkeuren = true;
      const zaken = [
        zaak,
        { ...zaak, zaakIdentificatie: 'ZAAK-2' },
        {
          ...zaak,
          zaakIdentificatie: 'ZAAK-3',
          zaaktype: { identificatie: 'PARKEREN', omschrijving: 'Parkeren' },
        },
        { ...zaak, zaakIdentificatie: 'ZAAK-4', zaaktype: null },
      ];
      const oudeZaakvoorkeur: ContactgegevenSource = {
        id: 'zaakadres',
        referentie: zaak.zaakIdentificatie,
        waarde: 'oud@example.org',
        type: 'Email',
        isGeverifieerd: true,
        isDefault: false,
        createdAt: null,
        lastUpdated: null,
        scopes: [],
      };
      const fetchContactgegevens = vi.fn(async () =>
        apiSuccessResult([oudeZaakvoorkeur])
      );
      const auth = getAuthProfileAndToken();

      const response = await fetchCommunicatievoorkeuren(
        auth,
        getBackend({
          fetchContactgegevens,
          fetchZaken: vi.fn(async () => apiSuccessResult(zaken)),
        }),
        { ...getAmsterdamKlantcontactConfig(), themaVoorkeurUitOpenZaak: true }
      );

      const meldingThema = 'OPENZAAK_ZAKEN_MELDING-OPENBARE-RUIMTE';
      const parkeerThema = 'OPENZAAK_ZAKEN_PARKEREN';
      expect(response.content?.themaKeuzeThemaIds).toEqual([
        meldingThema,
        parkeerThema,
      ]);
      expect(response.content?.zaken).toEqual(zaken);
      expect(response.content?.themasOnvolledig).toBe(true);
      expect(response.content?.zaakKanaalVoorkeuren).toEqual([]);
      expect(fetchContactgegevens).toHaveBeenCalledOnce();
      expect(
        response.content?.standaardContactgegevens?.Email.value
      ).toBeNull();
    });
  });
});
