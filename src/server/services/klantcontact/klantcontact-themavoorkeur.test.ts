import { describe, expect, it, vi } from 'vitest';

import type {
  GemeenteKlantcontactConfig,
  KlantcontactBackend,
  ProfielserviceBackend,
} from './klantcontact-backend-types.ts';
import {
  deleteThemaKanaalVoorkeur,
  fetchCommunicatievoorkeuren,
  setThemaKanaalVoorkeur,
} from './klantcontact-communicatievoorkeuren.ts';
import {
  getThemaKanaalVoorkeuren,
  getThemaKeuzeThemaIds,
  transformContactgegevenSource,
  withoutThemaContactgegevens,
  zaakIdentificatieAlsReferentie,
} from './klantcontact-helpers.ts';
import type { ContactgegevenSource } from './klantcontact-profieldienst-types.ts';
import { featureToggle } from './klantcontact-service-config.ts';
import { getAuthProfileAndToken } from '../../../testing/utils.ts';
import { logger } from '../../logging.ts';
import type { NotifyClient } from '../notifynl/notifynl-client.ts';
import {
  apiErrorResult,
  apiSuccessResult,
} from '../../../universal/helpers/api.ts';

vi.mock('../../logging.ts', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('../bag/my-locations.ts', () => ({
  fetchMyLocations: vi.fn(async () => apiSuccessResult([])),
}));

// Alleen testdata: verzonnen thema's, diensten en adressen.
const SCOPE_A = {
  dienstverlenerNaam: 'test-dienstverlener',
  dienstNaam: 'test-dienst-a',
};
const SCOPE_B = {
  dienstverlenerNaam: 'test-dienstverlener',
  dienstNaam: 'test-dienst-b',
};

const config: GemeenteKlantcontactConfig = {
  profielservice: {},
  zaakVoorkeur: {
    referentie: zaakIdentificatieAlsReferentie,
    kanalen: ['Email', 'Telefoonnummer'],
  },
  themaVoorkeur: {
    kanalen: {
      'test-thema-a': ['Email', 'Sms'],
      'test-thema-b': ['Berichtenbox'],
    },
    scopes: { 'test-thema-a': SCOPE_A, 'test-thema-b': SCOPE_B },
  },
};

function getScope(dienstId: string): ContactgegevenSource['scopes'][number] {
  return {
    partij: { identificatieType: 'BSN', identificatieNummer: '999999999' },
    dienst: { id: dienstId, beschrijving: `Beschrijving ${dienstId}` },
  };
}

function getContactgegeven(
  overrides: Partial<ContactgegevenSource>
): ContactgegevenSource {
  return {
    id: '1',
    type: 'Email',
    waarde: 'standaard@example.org',
    isGeverifieerd: true,
    isDefault: true,
    createdAt: '2025-01-01T10:00:00Z',
    lastUpdated: '2025-01-01T10:00:00Z',
    scopes: [],
    ...overrides,
  };
}

const standaardAdres = getContactgegeven({ id: 'standaard' });
const zaakAdres = getContactgegeven({
  id: 'zaak',
  waarde: 'zaak@example.org',
  isDefault: false,
  referentie: 'TEST-ZAAK-1',
});
const themaAdresA = getContactgegeven({
  id: 'thema-a',
  waarde: 'thema-a@example.org',
  isDefault: false,
  scopes: [getScope('test-dienst-a')],
});
const themaAdresB = getContactgegeven({
  id: 'thema-b',
  waarde: 'thema-b@example.org',
  isDefault: false,
  scopes: [getScope('test-dienst-b')],
});
// Een zaakadres blijft een zaakadres, ook als er een scope aan hangt.
const zaakAdresMetScope = getContactgegeven({
  id: 'zaak-met-scope',
  isDefault: false,
  referentie: 'TEST-ZAAK-2',
  scopes: [getScope('test-dienst-a')],
});

const nieuwContactgegeven = transformContactgegevenSource(
  getContactgegeven({
    id: 'nieuw',
    waarde: standaardAdres.waarde,
    isGeverifieerd: false,
    isDefault: false,
    scopes: [getScope('test-dienst-a')],
  }),
  'Email'
);

function getBackend(overrides: Partial<KlantcontactBackend> = {}) {
  return {
    fetchContactgegevens: vi
      .fn()
      .mockResolvedValue(
        apiSuccessResult([standaardAdres, zaakAdres, themaAdresB])
      ),
    createContactgegeven: vi
      .fn()
      .mockResolvedValue(apiSuccessResult(nieuwContactgegeven)),
    deleteContactgegeven: vi.fn().mockResolvedValue(apiSuccessResult(null)),
    verifyContactgegeven: vi.fn(),
    zaakIsVanGebruiker: vi.fn(),
    fetchZaken: vi.fn().mockResolvedValue(apiSuccessResult([])),
    ...overrides,
  } satisfies KlantcontactBackend;
}

describe('getThemaKanaalVoorkeuren', () => {
  it('geeft alleen de keuzes op themaniveau, niet het standaardadres of een zaakadres', () => {
    const result = getThemaKanaalVoorkeuren(
      config,
      apiSuccessResult([
        standaardAdres,
        zaakAdres,
        zaakAdresMetScope,
        themaAdresA,
        themaAdresB,
      ])
    );

    expect(result.map(({ themaId }) => themaId)).toEqual([
      'test-thema-a',
      'test-thema-b',
    ]);
    expect(result[0].contactgegeven.value).toBe('thema-a@example.org');
  });

  it('geeft geen themakeuzes als de gemeente geen themavoorkeur kent', () => {
    const zonderThema = { ...config, themaVoorkeur: undefined };

    expect(
      getThemaKanaalVoorkeuren(zonderThema, apiSuccessResult([themaAdresA]))
    ).toEqual([]);
  });

  it('geeft een lege lijst als de profielresponse mislukt is', () => {
    expect(
      getThemaKanaalVoorkeuren(config, apiErrorResult('Profiel mislukt', null))
    ).toEqual([]);
  });
});

describe('getThemaKeuzeThemaIds', () => {
  it("geeft alleen de thema's met een dienst en een kanaal dat de klant kan kiezen", () => {
    // test-thema-b staat alleen de Berichtenbox toe: geen zaakkanaal, dus de BFF weigert daar elke keuze.
    expect(getThemaKeuzeThemaIds(config)).toEqual(['test-thema-a']);
  });

  it("geeft geen thema's als de gemeente geen themavoorkeur kent", () => {
    expect(
      getThemaKeuzeThemaIds({ ...config, themaVoorkeur: undefined })
    ).toEqual([]);
  });

  it('slaat een thema met kanalen maar zonder dienst over', () => {
    expect(
      getThemaKeuzeThemaIds({
        ...config,
        themaVoorkeur: {
          kanalen: { 'zonder-dienst': ['Email'] },
          scopes: {},
        },
      })
    ).toEqual([]);
  });
});

describe('withoutThemaContactgegevens', () => {
  it('laat het standaardadres en zaakadressen staan en haalt de themaadressen weg', () => {
    const result = withoutThemaContactgegevens(
      config,
      apiSuccessResult([standaardAdres, zaakAdres, themaAdresA, themaAdresB])
    );

    expect(result.status).toBe('OK');
    expect(
      result.status === 'OK' && result.content.map(({ id }) => id)
    ).toEqual(['standaard', 'zaak']);
  });
});

function getNotifyClient(overrides: Partial<NotifyClient> = {}) {
  return {
    verstuurEmail: vi.fn().mockResolvedValue({ id: 'notify-1' }),
    verstuurSms: vi.fn().mockResolvedValue({ id: 'notify-2' }),
    ...overrides,
  } satisfies NotifyClient;
}

describe('setThemaKanaalVoorkeur', () => {
  const authProfileAndToken = getAuthProfileAndToken();
  const payload = {
    themaId: 'test-thema-a',
    kanaal: 'Email',
    value: 'standaard@example.org',
  } as const;

  it.each([
    { naam: 'onbekend thema', themaId: 'onbekend-thema' },
    { naam: 'naam van een object-eigenschap', themaId: 'constructor' },
  ])('geeft een fout zonder aanroepen: $naam', async ({ themaId }) => {
    const backend = getBackend();

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, themaId }
    );

    expect(response.status).toBe('ERROR');
    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
  });

  it('weigert een kanaal dat het thema niet toestaat', async () => {
    const backend = getBackend();

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, themaId: 'test-thema-b' }
    );

    expect(response.status).toBe('ERROR');
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
  });

  it('weigert elke themakeuze als de gemeente geen themavoorkeur kent', async () => {
    const backend = getBackend();
    const zonderThema = { ...config, themaVoorkeur: undefined };

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      zonderThema,
      payload
    );

    expect(response.status).toBe('ERROR');
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
  });

  it('geeft een fout en maakt niets aan of weg als de profielresponse mislukt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Profiel mislukt', null)),
    });

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(response.status).toBe('ERROR');
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  it('maakt zonder bestaande themakeuze een adres aan met de scope, zonder referentie en als niet-standaard', async () => {
    const backend = getBackend();

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(backend.createContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'Email',
      'standaard@example.org',
      { isDefault: false, scope: SCOPE_A }
    );
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
    expect(response).toEqual(
      apiSuccessResult({
        themaId: 'test-thema-a',
        contactgegeven: nieuwContactgegeven,
      })
    );
    expect(nieuwContactgegeven.isVerified).toBe(false);
  });

  it('vervangt een bestaande themakeuze: eerst aanmaken, dan het oude adres verwijderen', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([standaardAdres, zaakAdres, themaAdresA])
        ),
    });

    await setThemaKanaalVoorkeur(authProfileAndToken, backend, config, payload);

    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(1);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'thema-a'
    );
    expect(
      vi.mocked(backend.createContactgegeven).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(backend.deleteContactgegeven).mock.invocationCallOrder[0]
    );
  });

  it('raakt het standaardadres, een zaakadres en de keuze voor een ander thema niet aan', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([
            standaardAdres,
            zaakAdres,
            zaakAdresMetScope,
            themaAdresA,
            themaAdresB,
          ])
        ),
    });

    await setThemaKanaalVoorkeur(authProfileAndToken, backend, config, payload);

    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(1);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'thema-a'
    );
  });

  it('verwijdert niets als het aanmaken mislukt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiSuccessResult([standaardAdres, themaAdresA])),
      createContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Aanmaken mislukt', null)),
    });

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(response.status).toBe('ERROR');
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  it('geeft een fout als het oude adres niet verwijderd kan worden', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiSuccessResult([standaardAdres, themaAdresA])),
      deleteContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
    });

    const response = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(response.status).toBe('ERROR');
    expect(backend.deleteContactgegeven).toHaveBeenNthCalledWith(
      1,
      authProfileAndToken,
      'thema-a'
    );
    expect(backend.deleteContactgegeven).toHaveBeenNthCalledWith(
      2,
      authProfileAndToken,
      'nieuw'
    );
  });

  describe('bevestigingsmail', () => {
    it('stuurt een mail met het sjabloon voor een opgeslagen themavoorkeur naar het gekozen adres', async () => {
      const notifyClient = getNotifyClient();

      await setThemaKanaalVoorkeur(
        authProfileAndToken,
        getBackend(),
        config,
        payload,
        notifyClient
      );

      expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
      expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
        'themavoorkeurEmail',
        {
          emailAdres: 'standaard@example.org',
          personalisation: { thema: 'test-thema-a', kanaal: 'e-mail' },
        }
      );
    });

    it('stuurt geen mail als het aanmaken van de themavoorkeur mislukt', async () => {
      const notifyClient = getNotifyClient();
      const backend = getBackend({
        createContactgegeven: vi
          .fn()
          .mockResolvedValue(apiErrorResult('Aanmaken mislukt', null)),
      });

      const response = await setThemaKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload,
        notifyClient
      );

      expect(response.status).toBe('ERROR');
      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    it('stuurt geen mail als het verwijderen van de oude themavoorkeur mislukt', async () => {
      const notifyClient = getNotifyClient();
      const backend = getBackend({
        fetchContactgegevens: vi
          .fn()
          .mockResolvedValue(apiSuccessResult([standaardAdres, themaAdresA])),
        deleteContactgegeven: vi
          .fn()
          .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
      });

      const response = await setThemaKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload,
        notifyClient
      );

      expect(response.status).toBe('ERROR');
      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    it('geeft toch een succesresultaat en logt zonder e-mailadres als de mail mislukt', async () => {
      vi.mocked(logger.error).mockClear();
      const notifyClient = getNotifyClient({
        verstuurEmail: vi
          .fn()
          .mockRejectedValue(new Error('NotifyNL ligt eruit')),
      });

      const response = await setThemaKanaalVoorkeur(
        authProfileAndToken,
        getBackend(),
        config,
        payload,
        notifyClient
      );

      const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

      expect(response.status).toBe('OK');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logged).toContain('themavoorkeurEmail');
      expect(logged).not.toContain('standaard@example.org');
    });
  });
});

describe('deleteThemaKanaalVoorkeur', () => {
  const authProfileAndToken = getAuthProfileAndToken();

  it('verwijdert alleen de themakeuze en laat standaardadres, zaakadressen en een ander thema staan', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([
            standaardAdres,
            zaakAdres,
            zaakAdresMetScope,
            themaAdresA,
            themaAdresB,
          ])
        ),
    });

    const response = await deleteThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'test-thema-a'
    );

    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(1);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'thema-a'
    );
    expect(response).toEqual(apiSuccessResult(null));
  });

  it('is een succes als er geen themakeuze is om te verwijderen', async () => {
    const backend = getBackend();

    const response = await deleteThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'test-thema-a'
    );

    expect(response).toEqual(apiSuccessResult(null));
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  it('geeft een fout zonder aanroepen voor een onbekend thema', async () => {
    const backend = getBackend();

    const response = await deleteThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'onbekend-thema'
    );

    expect(response.status).toBe('ERROR');
    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  it('geeft een fout en verwijdert niets als de profielresponse mislukt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Profiel mislukt', null)),
    });

    const response = await deleteThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'test-thema-a'
    );

    expect(response.status).toBe('ERROR');
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  it('geeft een fout als de themakeuze niet verwijderd kan worden', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiSuccessResult([themaAdresA])),
      deleteContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
    });

    const response = await deleteThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'test-thema-a'
    );

    expect(response.status).toBe('ERROR');
  });

  describe('bevestigingsmail', () => {
    function getBackendMetThemaAdres() {
      return getBackend({
        fetchContactgegevens: vi
          .fn()
          .mockResolvedValue(
            apiSuccessResult([standaardAdres, zaakAdres, themaAdresA])
          ),
      });
    }

    it('stuurt een mail met het sjabloon voor een verwijderde themavoorkeur naar het verwijderde adres', async () => {
      const notifyClient = getNotifyClient();

      await deleteThemaKanaalVoorkeur(
        authProfileAndToken,
        getBackendMetThemaAdres(),
        config,
        'test-thema-a',
        notifyClient
      );

      expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
      expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
        'themavoorkeurVerwijderdEmail',
        {
          emailAdres: 'thema-a@example.org',
          personalisation: { thema: 'test-thema-a' },
        }
      );
    });

    it('stuurt geen mail als er geen themakeuze was om te verwijderen', async () => {
      const notifyClient = getNotifyClient();

      await deleteThemaKanaalVoorkeur(
        authProfileAndToken,
        getBackend(),
        config,
        'test-thema-a',
        notifyClient
      );

      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    it('stuurt geen mail als het verwijderen mislukt', async () => {
      const notifyClient = getNotifyClient();
      const backend = {
        ...getBackendMetThemaAdres(),
        deleteContactgegeven: vi
          .fn()
          .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
      };

      const response = await deleteThemaKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        'test-thema-a',
        notifyClient
      );

      expect(response.status).toBe('ERROR');
      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    it('geeft toch een succesresultaat en logt zonder e-mailadres als de mail mislukt', async () => {
      vi.mocked(logger.error).mockClear();
      const notifyClient = getNotifyClient({
        verstuurEmail: vi
          .fn()
          .mockRejectedValue(new Error('NotifyNL ligt eruit')),
      });

      const response = await deleteThemaKanaalVoorkeur(
        authProfileAndToken,
        getBackendMetThemaAdres(),
        config,
        'test-thema-a',
        notifyClient
      );

      const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

      expect(response.status).toBe('OK');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logged).toContain('themavoorkeurVerwijderdEmail');
      expect(logged).not.toContain('thema-a@example.org');
    });
  });
});

describe('fetchCommunicatievoorkeuren met themakeuzes', () => {
  function getProfielserviceBackend(contactgegevens: ContactgegevenSource[]) {
    return {
      fetchContactgegevens: vi.fn(async () =>
        apiSuccessResult(contactgegevens)
      ),
      fetchDienstverlener: vi.fn(async () => apiSuccessResult(null)),
      fetchZaken: vi.fn(async () => apiSuccessResult([])),
    } as unknown as ProfielserviceBackend;
  }

  it('geeft de themakeuzes apart en houdt het themaadres uit de standaardcontactgegevens', async () => {
    featureToggle.communicatievoorkeuren = true;
    // Het themaadres is het meest recent: zonder filter zou het als standaard-e-mail getoond worden.
    const recentThemaAdres = {
      ...themaAdresA,
      lastUpdated: '2026-01-01T10:00:00Z',
    };

    const response = await fetchCommunicatievoorkeuren(
      getAuthProfileAndToken(),
      getProfielserviceBackend([standaardAdres, recentThemaAdres]),
      config
    );

    expect(response.status).toBe('OK');
    expect(response.content?.standaardContactgegevens?.Email.value).toBe(
      'standaard@example.org'
    );
    expect(response.content?.themaKanaalVoorkeuren).toEqual([
      {
        themaId: 'test-thema-a',
        contactgegeven: expect.objectContaining({
          value: 'thema-a@example.org',
        }),
      },
    ]);
    expect(response.content?.themaKeuzeThemaIds).toEqual(['test-thema-a']);
  });

  it('geeft geen themakeuzes zonder config', async () => {
    featureToggle.communicatievoorkeuren = true;

    const response = await fetchCommunicatievoorkeuren(
      getAuthProfileAndToken(),
      getProfielserviceBackend([standaardAdres, themaAdresA])
    );

    expect(response.content?.themaKanaalVoorkeuren).toEqual([]);
    expect(response.content?.themaKeuzeThemaIds).toEqual([]);
  });
});
