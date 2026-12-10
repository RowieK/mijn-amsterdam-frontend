import type {
  GemeenteKlantcontactConfig,
  KlantcontactBackend,
} from './klantcontact-backend-types.ts';
import {
  deleteZaakKanaalVoorkeur,
  meldContactgegevenWijziging,
  setZaakKanaalVoorkeur,
} from './klantcontact-communicatievoorkeuren.ts';
import {
  transformContactgegevenSource,
  zaakIdentificatieAlsReferentie,
} from './klantcontact-helpers.ts';
import type { ContactgegevenSource } from './klantcontact-profieldienst-types.ts';
import type { NotifyClient } from '../notifynl/notifynl-client.ts';
import { getAuthProfileAndToken } from '../../../testing/utils.ts';
import { logger } from '../../logging.ts';
import {
  apiErrorResult,
  apiSuccessResult,
} from '../../../universal/helpers/api.ts';

vi.mock('../../logging.ts', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const ZAAK = 'Z-24-2238078';
const NIEUWE_WAARDE = 'nieuw@example.org';

const config: GemeenteKlantcontactConfig = {
  profielservice: {},
  zaakVoorkeur: {
    referentie: zaakIdentificatieAlsReferentie,
    kanalen: ['Email', 'Telefoonnummer'],
  },
};

function getContactgegeven(
  overrides: Partial<ContactgegevenSource>
): ContactgegevenSource {
  return {
    id: '1',
    type: 'Email',
    waarde: 'mokum@example.org',
    isGeverifieerd: true,
    isDefault: true,
    createdAt: '2025-01-01T10:00:00Z',
    lastUpdated: '2025-01-01T10:00:00Z',
    scopes: [],
    ...overrides,
  };
}

const nieuwContactgegeven = transformContactgegevenSource(
  getContactgegeven({
    id: 'nieuw',
    waarde: NIEUWE_WAARDE,
    isGeverifieerd: false,
    isDefault: false,
    referentie: ZAAK,
  }),
  'Email'
);

function getBackend(overrides: Partial<KlantcontactBackend> = {}) {
  return {
    fetchContactgegevens: vi.fn().mockResolvedValue(apiSuccessResult([])),
    createContactgegeven: vi
      .fn()
      .mockResolvedValue(apiSuccessResult(nieuwContactgegeven)),
    deleteContactgegeven: vi.fn().mockResolvedValue(apiSuccessResult(null)),
    verifyContactgegeven: vi.fn(),
    zaakIsVanGebruiker: vi.fn(),
    fetchZaken: vi.fn(),
    ...overrides,
  } satisfies KlantcontactBackend;
}

function getNotifyClient(overrides: Partial<NotifyClient> = {}) {
  return {
    verstuurEmail: vi.fn().mockResolvedValue({ id: 'notify-1' }),
    verstuurSms: vi.fn().mockResolvedValue({ id: 'notify-2' }),
    ...overrides,
  } satisfies NotifyClient;
}

describe('setZaakKanaalVoorkeur', () => {
  const authProfileAndToken = getAuthProfileAndToken();
  const payload = {
    zaakIdentificatie: ZAAK,
    kanaal: 'Email',
    value: NIEUWE_WAARDE,
  } as const;

  test('breekt af als de profielresponse faalt: geen create en geen delete', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Profiel ophalen mislukt', null)),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('ERROR');
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('geeft een duidelijke foutmelding bij een ongeldig e-mailadres, zonder iets op te slaan', async () => {
    const backend = getBackend();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, value: 'geen-emailadres' }
    );

    // 400: de invoer klopt niet, dus de frontend toont deze melding in plaats van "probeer het later opnieuw".
    expect(result).toEqual(
      apiErrorResult('Voer een geldig e-mailadres in', null, 400)
    );
    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
  });

  test('controleert het e-mailadres niet bij kanaal Telefoonnummer', async () => {
    const backend = getBackend();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { zaakIdentificatie: ZAAK, kanaal: 'Telefoonnummer', value: '0612345678' }
    );

    expect(result.status).toBe('OK');
  });

  test('maakt een nieuw adres met referentie en isDefault false, zonder delete als er geen zaakadres is', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([getContactgegeven({ id: 'standaard' })])
        ),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(backend.createContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'Email',
      NIEUWE_WAARDE,
      { referentie: ZAAK, isDefault: false }
    );
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
    expect(result).toEqual(
      apiSuccessResult({
        zaakIdentificatie: ZAAK,
        contactgegeven: nieuwContactgegeven,
      })
    );
  });

  test('maakt het nieuwe adres vóór het verwijderen van het oude en laat andere adressen staan', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi.fn().mockResolvedValue(
        apiSuccessResult([
          getContactgegeven({ id: 'standaard' }),
          getContactgegeven({ id: 'andere-zaak', referentie: 'Z-24-1' }),
          getContactgegeven({
            id: 'oud',
            referentie: ZAAK,
            isDefault: false,
          }),
        ])
      ),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('OK');
    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(1);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'oud'
    );
    expect(
      vi.mocked(backend.createContactgegeven).mock.invocationCallOrder[0]
    ).toBeLessThan(
      vi.mocked(backend.deleteContactgegeven).mock.invocationCallOrder[0]
    );
  });

  test('verwijdert niets als het aanmaken van het nieuwe adres faalt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([getContactgegeven({ id: 'oud', referentie: ZAAK })])
        ),
      createContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Aanmaken mislukt', null)),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('ERROR');
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('geeft een fout als het verwijderen van het oude adres faalt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([getContactgegeven({ id: 'oud', referentie: ZAAK })])
        ),
      deleteContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('ERROR');
  });

  describe('mislukte vervanging terugdraaien', () => {
    const OUDE_WAARDE = 'oud@example.org';

    function getBackendMetOudAdres(
      deleteContactgegeven: KlantcontactBackend['deleteContactgegeven']
    ) {
      return getBackend({
        fetchContactgegevens: vi.fn().mockResolvedValue(
          apiSuccessResult([
            getContactgegeven({
              id: 'oud',
              waarde: OUDE_WAARDE,
              referentie: ZAAK,
              isDefault: false,
            }),
          ])
        ),
        deleteContactgegeven,
      });
    }

    test('verwijdert het nieuwe adres weer als het verwijderen van het oude adres faalt', async () => {
      const deleteContactgegeven = vi.fn(async (_auth: unknown, id: string) =>
        id === 'oud'
          ? apiErrorResult('Verwijderen mislukt', null)
          : apiSuccessResult(null)
      );
      const backend = getBackendMetOudAdres(
        deleteContactgegeven as unknown as KlantcontactBackend['deleteContactgegeven']
      );

      const result = await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(result).toEqual(
        apiErrorResult('Verwijderen van de oude zaakvoorkeur mislukt', null)
      );
      expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
        authProfileAndToken,
        'nieuw'
      );
    });

    test('draait pas terug nadat het verwijderen van het oude adres is geprobeerd', async () => {
      const deleteContactgegeven = vi.fn(async (_auth: unknown, id: string) =>
        id === 'oud'
          ? apiErrorResult('Verwijderen mislukt', null)
          : apiSuccessResult(null)
      );
      const backend = getBackendMetOudAdres(
        deleteContactgegeven as unknown as KlantcontactBackend['deleteContactgegeven']
      );

      await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(
        vi.mocked(backend.deleteContactgegeven).mock.calls.map(([, id]) => id)
      ).toEqual(['oud', 'nieuw']);
    });

    test('geeft een duidelijke fout zonder contactgegevens als het terugdraaien ook faalt', async () => {
      const backend = getBackendMetOudAdres(
        vi.fn().mockResolvedValue(apiErrorResult('Verwijderen mislukt', null))
      );

      const result = await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(result.status).toBe('ERROR');
      expect(result.content).toBeNull();
      expect(JSON.stringify(result)).toContain('terugdraaien');
      expect(JSON.stringify(result)).not.toContain(NIEUWE_WAARDE);
      expect(JSON.stringify(result)).not.toContain(OUDE_WAARDE);
    });

    test('draait ook terug als maar een van meerdere oude adressen niet verwijderd kan worden', async () => {
      const deleteContactgegeven = vi.fn(async (_auth: unknown, id: string) =>
        id === 'oud-2'
          ? apiErrorResult('Verwijderen mislukt', null)
          : apiSuccessResult(null)
      );
      const backend = getBackend({
        fetchContactgegevens: vi
          .fn()
          .mockResolvedValue(
            apiSuccessResult([
              getContactgegeven({ id: 'oud-1', referentie: ZAAK }),
              getContactgegeven({ id: 'oud-2', referentie: ZAAK }),
            ])
          ),
        deleteContactgegeven:
          deleteContactgegeven as unknown as KlantcontactBackend['deleteContactgegeven'],
      });

      const result = await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(result.status).toBe('ERROR');
      expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
        authProfileAndToken,
        'nieuw'
      );
    });

    test('draait niet terug als alle oude adressen zijn verwijderd', async () => {
      const backend = getBackendMetOudAdres(
        vi.fn().mockResolvedValue(apiSuccessResult(null))
      );

      const result = await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(result.status).toBe('OK');
      expect(backend.deleteContactgegeven).not.toHaveBeenCalledWith(
        authProfileAndToken,
        'nieuw'
      );
    });

    test('de volgende keuze voor dezelfde zaak ruimt alle adressen met die referentie op, ook een achtergebleven adres', async () => {
      const backend = getBackend({
        fetchContactgegevens: vi.fn().mockResolvedValue(
          apiSuccessResult([
            getContactgegeven({ id: 'standaard' }),
            getContactgegeven({ id: 'oud', referentie: ZAAK }),
            getContactgegeven({
              id: 'achtergebleven',
              referentie: ZAAK,
              isGeverifieerd: false,
            }),
            getContactgegeven({ id: 'andere-zaak', referentie: 'Z-24-1' }),
          ])
        ),
      });

      const result = await setZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        payload
      );

      expect(result.status).toBe('OK');
      expect(
        vi
          .mocked(backend.deleteContactgegeven)
          .mock.calls.map(([, id]) => id)
          .toSorted()
      ).toEqual(['achtergebleven', 'oud']);
    });
  });

  test('verwijdert alle oude adressen met dezelfde referentie (duplicaten)', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi.fn().mockResolvedValue(
        apiSuccessResult([
          getContactgegeven({ id: 'oud-1', referentie: ZAAK }),
          getContactgegeven({
            id: 'oud-2',
            type: 'Telefoonnummer',
            referentie: ZAAK,
          }),
        ])
      ),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('OK');
    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(2);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'oud-1'
    );
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'oud-2'
    );
  });

  test.each([
    {
      naam: 'kanaal niet toegestaan in de config',
      config: {
        ...config,
        zaakVoorkeur: { ...config.zaakVoorkeur, kanalen: ['Telefoonnummer'] },
      } satisfies GemeenteKlantcontactConfig,
      payload,
    },
    {
      naam: 'ongeldige zaakidentificatie',
      config,
      payload: { ...payload, zaakIdentificatie: 'Z/24/1' },
    },
  ])('geeft een fout zonder backend-aanroepen: $naam', async (testCase) => {
    const backend = getBackend();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      testCase.config,
      testCase.payload
    );

    expect(result.status).toBe('ERROR');
    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('toont in het resultaat dat het nieuwe adres nog geverifieerd moet worden', async () => {
    const backend = getBackend();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.content?.contactgegeven.isVerified).toBe(false);
  });

  test('stuurt een bevestigingsmail via NotifyNL als het kanaal Email is', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient();

    await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload,
      notifyClient
    );

    expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'zaakvoorkeurEmail',
      {
        emailAdres: NIEUWE_WAARDE,
        personalisation: { zaak: ZAAK },
      }
    );
  });

  test('stuurt geen mail als het kanaal Telefoonnummer is', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient();

    await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, kanaal: 'Telefoonnummer', value: '0612345678' },
      notifyClient
    );

    expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
  });

  test('stuurt een bevestigingssms via NotifyNL als het kanaal Telefoonnummer is, met het nummer internationaal', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient();

    await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, kanaal: 'Telefoonnummer', value: '06 12345678' },
      notifyClient
    );

    expect(notifyClient.verstuurSms).toHaveBeenCalledTimes(1);
    expect(notifyClient.verstuurSms).toHaveBeenCalledWith('zaakvoorkeurSms', {
      telefoonnummer: '+31612345678',
      personalisation: { zaak: ZAAK },
    });
  });

  test('stuurt geen sms als het kanaal Email is', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient();

    await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload,
      notifyClient
    );

    expect(notifyClient.verstuurSms).not.toHaveBeenCalled();
  });

  test('geeft een duidelijke foutmelding bij een ongeldig telefoonnummer, zonder iets op te slaan of te versturen', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, kanaal: 'Telefoonnummer', value: '0201234567' },
      notifyClient
    );

    expect(result).toEqual(
      apiErrorResult(
        'Voer een geldig Nederlands mobiel telefoonnummer in',
        null,
        400
      )
    );
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
    expect(notifyClient.verstuurSms).not.toHaveBeenCalled();
  });

  test('geeft toch een succesresultaat als de bevestigingssms mislukt en logt zonder het telefoonnummer', async () => {
    vi.mocked(logger.error).mockClear();
    const backend = getBackend();
    const notifyClient = getNotifyClient({
      verstuurSms: vi
        .fn()
        .mockRejectedValue(new Error('HTTP 400 | ValidationError')),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { ...payload, kanaal: 'Telefoonnummer', value: '0612345678' },
      notifyClient
    );

    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

    expect(result.status).toBe('OK');
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logged).toContain('zaakvoorkeurSms');
    expect(logged).not.toContain('612345678');
  });

  test('geeft toch een succesresultaat als de bevestigingsmail mislukt', async () => {
    const backend = getBackend();
    const notifyClient = getNotifyClient({
      verstuurEmail: vi.fn().mockRejectedValue(new Error('NotifyNL ligt eruit')),
    });

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload,
      notifyClient
    );

    expect(result.status).toBe('OK');
  });

  test('logt een duidelijke fout als de bevestigingsmail mislukt, zonder het e-mailadres', async () => {
    vi.mocked(logger.error).mockClear();
    const backend = getBackend();
    const notifyClient = getNotifyClient({
      verstuurEmail: vi
        .fn()
        .mockRejectedValue(new Error('Sjabloon zaakvoorkeurEmail ontbreekt')),
    });

    await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload,
      notifyClient
    );

    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logged).toContain('zaakvoorkeurEmail');
    expect(logged).not.toContain(NIEUWE_WAARDE);
  });

  test('slaat de bevestigingsmail over zonder notifyClient', async () => {
    const backend = getBackend();

    const result = await setZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      payload
    );

    expect(result.status).toBe('OK');
  });
});

describe('deleteZaakKanaalVoorkeur', () => {
  const authProfileAndToken = getAuthProfileAndToken();

  test('verwijdert het zaakadres en laat andere adressen staan', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi.fn().mockResolvedValue(
        apiSuccessResult([
          getContactgegeven({ id: 'standaard' }),
          getContactgegeven({ id: 'andere-zaak', referentie: 'Z-24-1' }),
          getContactgegeven({
            id: 'zaakadres',
            referentie: ZAAK,
            isDefault: false,
          }),
        ])
      ),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      ZAAK
    );

    expect(result).toEqual(apiSuccessResult(null));
    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(1);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'zaakadres'
    );
    expect(backend.createContactgegeven).not.toHaveBeenCalled();
  });

  test('verwijdert alle adressen met dezelfde referentie (duplicaten)', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi.fn().mockResolvedValue(
        apiSuccessResult([
          getContactgegeven({ id: 'oud-1', referentie: ZAAK }),
          getContactgegeven({
            id: 'oud-2',
            type: 'Telefoonnummer',
            referentie: ZAAK,
          }),
        ])
      ),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      ZAAK
    );

    expect(result.status).toBe('OK');
    expect(backend.deleteContactgegeven).toHaveBeenCalledTimes(2);
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'oud-1'
    );
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'oud-2'
    );
  });

  test('is een succes zonder delete als er geen zaakadres is', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([getContactgegeven({ id: 'standaard' })])
        ),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      ZAAK
    );

    expect(result).toEqual(apiSuccessResult(null));
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('breekt af als de profielresponse faalt: niets wordt verwijderd', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Profiel ophalen mislukt', null)),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      ZAAK
    );

    expect(result.status).toBe('ERROR');
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('geeft een fout als een delete faalt', async () => {
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([getContactgegeven({ id: 'oud', referentie: ZAAK })])
        ),
      deleteContactgegeven: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      ZAAK
    );

    expect(result.status).toBe('ERROR');
  });

  test('geeft een fout zonder backend-aanroepen bij een ongeldige zaakidentificatie', async () => {
    const backend = getBackend();

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      'Z/24/1'
    );

    expect(result.status).toBe('ERROR');
    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
    expect(backend.deleteContactgegeven).not.toHaveBeenCalled();
  });

  test('gebruikt de referentiestrategie van de gemeente-config', async () => {
    const gemeenteConfig: GemeenteKlantcontactConfig = {
      ...config,
      zaakVoorkeur: {
        ...config.zaakVoorkeur,
        referentie: (zaakIdentificatie) =>
          zaakIdentificatie.replaceAll('/', '-'),
      },
    };
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(
          apiSuccessResult([
            getContactgegeven({ id: 'zaakadres', referentie: 'Z-24-1' }),
          ])
        ),
    });

    const result = await deleteZaakKanaalVoorkeur(
      authProfileAndToken,
      backend,
      gemeenteConfig,
      'Z/24/1'
    );

    expect(result.status).toBe('OK');
    expect(backend.deleteContactgegeven).toHaveBeenCalledWith(
      authProfileAndToken,
      'zaakadres'
    );
  });

  describe('bevestigingsmail', () => {
    const OUD_ADRES = 'oud@example.org';

    function getBackendMetZaakadres(type: 'Email' | 'Telefoonnummer' = 'Email') {
      return getBackend({
        fetchContactgegevens: vi.fn().mockResolvedValue(
          apiSuccessResult([
            getContactgegeven({
              id: 'zaakadres',
              type,
              waarde: type === 'Email' ? OUD_ADRES : '0612345678',
              referentie: ZAAK,
              isDefault: false,
            }),
          ])
        ),
      });
    }

    test('stuurt een mail met het sjabloon voor een verwijderde zaakvoorkeur naar het verwijderde e-mailadres', async () => {
      const notifyClient = getNotifyClient();

      await deleteZaakKanaalVoorkeur(
        authProfileAndToken,
        getBackendMetZaakadres(),
        config,
        ZAAK,
        notifyClient
      );

      expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
      expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
        'zaakvoorkeurVerwijderdEmail',
        { emailAdres: OUD_ADRES, personalisation: { zaak: ZAAK } }
      );
    });

    test('stuurt geen mail als de verwijderde voorkeur een telefoonnummer was', async () => {
      const notifyClient = getNotifyClient();

      await deleteZaakKanaalVoorkeur(
        authProfileAndToken,
        getBackendMetZaakadres('Telefoonnummer'),
        config,
        ZAAK,
        notifyClient
      );

      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    test('stuurt geen mail als het verwijderen mislukt', async () => {
      const notifyClient = getNotifyClient();
      const backend = {
        ...getBackendMetZaakadres(),
        deleteContactgegeven: vi
          .fn()
          .mockResolvedValue(apiErrorResult('Verwijderen mislukt', null)),
      };

      const result = await deleteZaakKanaalVoorkeur(
        authProfileAndToken,
        backend,
        config,
        ZAAK,
        notifyClient
      );

      expect(result.status).toBe('ERROR');
      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    test('stuurt geen mail als er geen zaakadres is om te verwijderen', async () => {
      const notifyClient = getNotifyClient();

      await deleteZaakKanaalVoorkeur(
        authProfileAndToken,
        getBackend(),
        config,
        ZAAK,
        notifyClient
      );

      expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
    });

    test('geeft toch een succesresultaat en logt zonder e-mailadres als de mail mislukt', async () => {
      vi.mocked(logger.error).mockClear();
      const notifyClient = getNotifyClient({
        verstuurEmail: vi.fn().mockRejectedValue(new Error('NotifyNL ligt eruit')),
      });

      const result = await deleteZaakKanaalVoorkeur(
        authProfileAndToken,
        getBackendMetZaakadres(),
        config,
        ZAAK,
        notifyClient
      );

      const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

      expect(result.status).toBe('OK');
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logged).toContain('zaakvoorkeurVerwijderdEmail');
      expect(logged).not.toContain(OUD_ADRES);
    });
  });
});

describe('meldContactgegevenWijziging', () => {
  const authProfileAndToken = getAuthProfileAndToken();
  const STANDAARD = 'standaard@example.org';

  const standaardAdres = getContactgegeven({
    id: 'standaard',
    waarde: STANDAARD,
  });
  const nieuwAdres = getContactgegeven({
    id: 'nieuw',
    waarde: 'nieuw@example.org',
    isGeverifieerd: false,
    isDefault: false,
  });

  function getBackendMet(...contactgegevens: ContactgegevenSource[]) {
    return getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiSuccessResult(contactgegevens)),
    });
  }

  test('meldt een toegevoegd e-mailadres bij het bestaande geverifieerde adres, niet bij het nieuwe', async () => {
    const notifyClient = getNotifyClient();

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(standaardAdres, nieuwAdres),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'nieuw' }
    );

    expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'contactgegevenToegevoegdEmail',
      {
        emailAdres: STANDAARD,
        personalisation: { contactgegeven: 'e-mailadres' },
      }
    );
  });

  test('noemt een telefoonnummer een telefoonnummer', async () => {
    const notifyClient = getNotifyClient();

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(
        standaardAdres,
        getContactgegeven({ id: 'tel', type: 'Telefoonnummer' })
      ),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Telefoonnummer', id: 'tel' }
    );

    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'contactgegevenToegevoegdEmail',
      {
        emailAdres: STANDAARD,
        personalisation: { contactgegeven: 'telefoonnummer' },
      }
    );
  });

  test('meldt een verwijderd adres bij een ander geverifieerd e-mailadres', async () => {
    const notifyClient = getNotifyClient();

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(standaardAdres),
      config,
      notifyClient,
      { gebeurtenis: 'verwijderd', type: 'Email', id: 'weg' }
    );

    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'contactgegevenVerwijderdEmail',
      {
        emailAdres: STANDAARD,
        personalisation: { contactgegeven: 'e-mailadres' },
      }
    );
  });

  test('kiest het standaardadres en stuurt precies een mail', async () => {
    const notifyClient = getNotifyClient();
    const ander = getContactgegeven({
      id: 'ander',
      waarde: 'ander@example.org',
      isDefault: false,
    });

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(ander, standaardAdres, nieuwAdres),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'nieuw' }
    );

    expect(notifyClient.verstuurEmail).toHaveBeenCalledTimes(1);
    expect(notifyClient.verstuurEmail).toHaveBeenCalledWith(
      'contactgegevenToegevoegdEmail',
      expect.objectContaining({ emailAdres: STANDAARD })
    );
  });

  test('stuurt niets als er alleen ongeverifieerde of zaakadressen zijn, of het adres zelf', async () => {
    const notifyClient = getNotifyClient();
    const zaakAdres = getContactgegeven({
      id: 'zaak',
      waarde: 'zaak@example.org',
      isDefault: false,
      referentie: ZAAK,
    });

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(nieuwAdres, zaakAdres, standaardAdres),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'standaard' }
    );

    expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
  });

  test('stuurt niets voor een ander type contactgegeven', async () => {
    const notifyClient = getNotifyClient();

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(standaardAdres),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Berichtenbox', id: 'box' }
    );

    expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
  });

  test('stuurt niets en gooit niet als het ophalen van de contactgegevens mislukt', async () => {
    const notifyClient = getNotifyClient();
    const backend = getBackend({
      fetchContactgegevens: vi
        .fn()
        .mockResolvedValue(apiErrorResult('Ophalen mislukt', null)),
    });

    await meldContactgegevenWijziging(
      authProfileAndToken,
      backend,
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'nieuw' }
    );

    expect(notifyClient.verstuurEmail).not.toHaveBeenCalled();
  });

  test('doet niets zonder notifyClient', async () => {
    const backend = getBackendMet(standaardAdres);

    await meldContactgegevenWijziging(
      authProfileAndToken,
      backend,
      config,
      undefined,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'nieuw' }
    );

    expect(backend.fetchContactgegevens).not.toHaveBeenCalled();
  });

  test('logt zonder e-mailadres als de mail mislukt en gooit niet', async () => {
    vi.mocked(logger.error).mockClear();
    const notifyClient = getNotifyClient({
      verstuurEmail: vi.fn().mockRejectedValue(new Error('NotifyNL ligt eruit')),
    });

    await meldContactgegevenWijziging(
      authProfileAndToken,
      getBackendMet(standaardAdres, nieuwAdres),
      config,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type: 'Email', id: 'nieuw' }
    );

    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logged).toContain('contactgegevenToegevoegdEmail');
    expect(logged).not.toContain(STANDAARD);
  });
});
