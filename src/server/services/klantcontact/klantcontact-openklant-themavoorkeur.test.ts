import type * as backendModule from './klantcontact-backend.ts';
import {
  klantcontactBackend,
  klantcontactConfig,
  notifyClient,
} from './klantcontact-backend.ts';
import { fetchCommunicatievoorkeuren } from './klantcontact-communicatievoorkeuren.ts';
import {
  getThemaReferentie,
  isValidZaakReferentie,
} from './klantcontact-helpers.ts';
import type { DigitaalAdresPayloadSource } from './klantcontact-openklant-types.ts';
import {
  handleDeleteThemaKanaalVoorkeur,
  handleSetThemaKanaalVoorkeur,
} from './klantcontact-route-handlers.ts';
import { verwerkThemaUpdates } from './klantcontact-thema-updates.ts';
import { remoteApiHost } from '../../../testing/setup.ts';
import {
  remoteApi,
  RequestMock,
  ResponseAuthenticatedMock,
} from '../../../testing/utils.ts';
import { apiSuccessResult } from '../../../universal/helpers/api.ts';

vi.mock('../bag/my-locations.ts', () => ({
  fetchMyLocations: vi.fn(async () => apiSuccessResult([])),
}));

// Gebruik de echte OpenKlant-, OpenZaak- en NotifyNL-clients met lokale HTTP-stubs.
vi.mock('./klantcontact-backend.ts', async (importOriginal) => {
  const origineel = await importOriginal<typeof backendModule>();
  const { createNotifyNlClient } =
    await import('../notifynl/notifynl-client.ts');
  const { remoteApiHost } = await import('../../../testing/setup.ts');
  const config = {
    ...origineel.klantcontactConfig,
    themaVoorkeurUitOpenZaak: true,
  };
  return {
    ...origineel,
    klantcontactConfig: config,
    klantcontactBackend: origineel.createKlantcontactBackend(
      'openklant',
      config
    ),
    notifyClient: createNotifyNlClient(
      {
        baseUrl: remoteApiHost,
        apiKey:
          'test-44444444-4444-4444-8444-444444444444-55555555-5555-4555-8555-555555555555',
      },
      {
        themavoorkeurSms: '66666666-6666-4666-8666-666666666666',
        themaUpdateSms: '77777777-7777-4777-8777-777777777777',
      }
    ),
  };
});

const themaId = 'OPENZAAK_ZAKEN_PARKEREN';
const bsn = '999990019';
const basis = '/klantinteracties/api/v1';
const catalogus = '/catalogi/api/v1/zaaktypen';
const partij = {
  uuid: 'partij',
  url: `${remoteApiHost}${basis}/partijen/partij`,
};
const nummer: DigitaalAdresPayloadSource = {
  verstrektDoorPartij: partij,
  adres: '0612345678',
  soortDigitaalAdres: 'telefoonnummer',
  isStandaardAdres: true,
  verificatieDatum: '2026-01-31',
};
const themaRef = getThemaReferentie({
  dienstverlenerNaam: 'openzaak',
  dienstNaam: 'PARKEREN',
});

function zaak(identificatie: string, type: string, initiator = bsn) {
  return {
    identificatie,
    bronorganisatie: '123456782',
    zaaktype: `${remoteApiHost}${catalogus}/${type}`,
    _expand: {
      rollen: [
        {
          omschrijvingGeneriek: 'initiator',
          betrokkeneType: 'natuurlijk_persoon',
          betrokkeneIdentificatie: { inpBsn: initiator },
        },
      ],
    },
  };
}

function mockZaken(aantal: number, alleenEersteZaaktype = false) {
  const zaken = [
    zaak('ZAAK-1', 'v1'),
    zaak('ZAAK-2', 'v2'),
    zaak('ZAAK-3', 'afval'),
    zaak('ZAAK-4', 'vreemd', '999990020'),
  ];
  remoteApi
    .get('/zaken/api/v1/zaken')
    .query(true)
    .times(aantal)
    .reply(200, () => ({ count: zaken.length, next: null, results: zaken }));
  for (const versie of alleenEersteZaaktype ? ['v1'] : ['v1', 'v2']) {
    remoteApi
      .get(`${catalogus}/${versie}`)
      .times(aantal)
      .reply(200, { identificatie: 'PARKEREN', omschrijving: 'Parkeren' });
  }
  if (!alleenEersteZaaktype) {
    remoteApi
      .get(`${catalogus}/afval`)
      .times(aantal)
      .reply(200, { identificatie: 'AFVAL', omschrijving: 'Afval' });
  }
  return zaken;
}

function mockPartij(aantal: number) {
  const adressen = [
    { ...nummer, uuid: 'mobiel' },
    {
      ...nummer,
      uuid: 'oud',
      isStandaardAdres: false,
      referentie: 'ZAAK-1',
      adres: '+31698765432',
    },
  ];
  remoteApi
    .get(`${basis}/partijen`)
    .query(true)
    .times(aantal)
    .reply(200, () => ({
      next: null,
      count: 1,
      results: [
        {
          ...partij,
          partijIdentificatoren: [
            {
              partijIdentificator: {
                codeObjecttype: 'natuurlijk_persoon',
                codeSoortObjectId: 'bsn',
                objectId: bsn,
              },
            },
          ],
          _expand: { digitaleAdressen: adressen },
        },
      ],
    }));
  return adressen;
}

function verzoek() {
  const req = RequestMock.new().get();
  const res = ResponseAuthenticatedMock.new();
  res.locals.authProfileAndToken.profile.id = bsn;
  req.body = { themaId, kanaal: 'Telefoonnummer', value: '+31612345678' };
  return { req, res };
}

afterEach(() => {
  vi.restoreAllMocks();
});

test.each([201, 400])(
  'één themakeuze blijft na herladen gelden voor bestaande en nieuwe zaken (NotifyNL %i)',
  async (status) => {
    const { req, res } = verzoek();
    const auth = res.locals.authProfileAndToken;
    const zaken = mockZaken(7);
    const adressen = mockPartij(9);
    const sms = vi.spyOn(notifyClient!, 'verstuurSms');
    const email = vi.spyOn(notifyClient!, 'verstuurEmail');
    remoteApi.post(`${basis}/digitaleadressen`).reply(201, (_uri, body) => {
      const adres = { ...(body as DigitaalAdresPayloadSource), uuid: 'thema' };
      adressen.push(adres);
      return adres;
    });
    const aangemeld: string[] = [];
    remoteApi
      .post('/v2/notifications/sms', {
        phone_number: '+31612345678',
        template_id: '66666666-6666-4666-8666-666666666666',
        personalisation: { thema: 'Parkeren' },
      })
      .reply(status, () => {
        aangemeld.push(...adressen.map(({ uuid }) => uuid));
        return status === 201
          ? { id: 'sms' }
          : { errors: [{ message: 'Geweigerd' }] };
      });

    await handleSetThemaKanaalVoorkeur(req, res);
    expect(res.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'OK' })
    );
    expect(res.send.mock.calls[0][0].content.smsBevestigingMislukt).toBe(
      status === 400 ? true : undefined
    );
    expect(aangemeld).toEqual(['mobiel', 'oud', 'thema']);
    expect(themaRef).toMatch(/^THEMA_[A-Za-z0-9_-]{43}$/);
    expect(isValidZaakReferentie(themaRef)).toBe(false);
    expect(adressen[2]).toEqual({
      ...nummer,
      uuid: 'thema',
      isStandaardAdres: false,
      referentie: themaRef,
      adres: '+31612345678',
    });

    zaken.push(zaak('ZAAK-5', 'v2'));
    const proef = () =>
      verwerkThemaUpdates(
        auth,
        klantcontactBackend,
        klantcontactConfig,
        ['ZAAK-1', 'ZAAK-3', 'ZAAK-5'],
        { proef: true }
      );
    expect((await proef()).content).toEqual([
      { thema: 'Parkeren', status: 'proef' },
    ]);
    const herladen = () =>
      fetchCommunicatievoorkeuren(
        auth,
        klantcontactBackend,
        klantcontactConfig
      );
    const voorkeuren = (await herladen()).content;
    expect(voorkeuren?.zaken).toHaveLength(4);
    expect(voorkeuren?.themaKeuzeThemaIds).toEqual([
      themaId,
      'OPENZAAK_ZAKEN_AFVAL',
    ]);
    expect(voorkeuren?.zaakKanaalVoorkeuren).toEqual([]);
    expect(voorkeuren?.standaardContactgegevens?.Telefoonnummer.id).toBe(
      'mobiel'
    );
    expect(voorkeuren?.themaKanaalVoorkeuren).toEqual([
      {
        themaId,
        contactgegeven: expect.objectContaining({
          id: 'thema',
          value: '+31612345678',
          isVerified: true,
        }),
      },
    ]);

    req.body.value = '06 1234 5678';
    await handleSetThemaKanaalVoorkeur(req, res);
    expect(res.statusCode).toBe(200);
    expect(sms).toHaveBeenCalledOnce();
    expect(email).not.toHaveBeenCalled();

    remoteApi.delete(`${basis}/digitaleadressen/thema`).reply(204, () => {
      adressen.pop();
      return '';
    });
    req.body = { themaId };
    await handleDeleteThemaKanaalVoorkeur(req, res);
    expect(res.statusCode).toBe(200);
    expect((await herladen()).content?.themaKanaalVoorkeuren).toEqual([]);
    expect((await proef()).content).toEqual([]);
    expect(adressen.map(({ uuid }) => uuid)).toEqual(['mobiel', 'oud']);
    expect(sms).toHaveBeenCalledOnce();
    expect(remoteApi.isDone()).toBe(true);
  }
);

test('wijzigt alleen de e-mailkeuze van dit thema in sms en bevestigt pas na de update', async () => {
  const { req, res } = verzoek();
  mockZaken(1);
  const adressen = mockPartij(2);
  const andereRef = getThemaReferentie({
    dienstverlenerNaam: 'openzaak',
    dienstNaam: 'AFVAL',
  });
  const email: DigitaalAdresPayloadSource = {
    ...nummer,
    adres: 'test@example.org',
    soortDigitaalAdres: 'email',
    isStandaardAdres: false,
  };
  const parkeren = { ...email, uuid: 'parkeren', referentie: themaRef };
  adressen.push(parkeren, { ...email, uuid: 'afval', referentie: andereRef });
  remoteApi
    .patch(`${basis}/digitaleadressen/parkeren`)
    .reply(200, (_uri, body) => Object.assign(parkeren, body));
  let bijVerzending: string | undefined;
  const sms = vi
    .spyOn(notifyClient!, 'verstuurSms')
    .mockImplementation(async () => {
      bijVerzending = parkeren.adres;
      return { id: 'bericht' };
    });
  await handleSetThemaKanaalVoorkeur(req, res);
  expect(bijVerzending).toBe('+31612345678');
  expect(adressen.find(({ uuid }) => uuid === 'afval')?.adres).toBe(
    email.adres
  );
  expect(
    res.send.mock.calls[0][0].content.smsBevestigingMislukt
  ).toBeUndefined();
  expect(adressen.filter(({ referentie }) => referentie === themaRef)).toEqual([
    expect.objectContaining({
      uuid: 'parkeren',
      soortDigitaalAdres: 'telefoonnummer',
      adres: '+31612345678',
    }),
  ]);
  expect(sms).toHaveBeenCalledOnce();
  expect(remoteApi.isDone()).toBe(true);
});

const woz = {
  identificatie: 'MA-TEST-BEZWAAR-WOZ',
  omschrijving: 'Bezwaar WOZ-beschikking',
};
const wozRef = getThemaReferentie({
  dienstverlenerNaam: 'openzaak',
  dienstNaam: woz.identificatie,
});

function mockWoz(aantal: number) {
  const zaken = [zaak('WOZ-1', 'woz'), zaak('WOZ-2', 'woz')];
  remoteApi
    .get('/zaken/api/v1/zaken')
    .query(true)
    .times(aantal)
    .reply(200, { count: zaken.length, next: null, results: zaken });
  remoteApi.get(`${catalogus}/woz`).times(aantal).reply(200, woz);
}

function wisselWozNaarEmail(aantal: number) {
  const { req, res } = verzoek();
  const adressen = mockPartij(aantal);
  const email: DigitaalAdresPayloadSource = {
    ...nummer,
    soortDigitaalAdres: 'email',
    adres: 'woz+test@example.org',
    verificatieDatum: '2026-02-20',
  };
  req.body = {
    themaId: `OPENZAAK_ZAKEN_${woz.identificatie}`,
    kanaal: 'Email',
    value: email.adres,
  };
  const oud = {
    ...nummer,
    uuid: 'woz-sms',
    referentie: wozRef,
    isStandaardAdres: false,
  };
  adressen.push(
    { ...email, uuid: 'profiel-email' },
    { ...oud, uuid: 'parkeren', referentie: themaRef },
    oud
  );
  const nieuw = { ...email, referentie: wozRef, isStandaardAdres: false };
  const sms = vi.spyOn(notifyClient!, 'verstuurSms');
  const mail = vi
    .spyOn(notifyClient!, 'verstuurEmail')
    .mockResolvedValue({ id: 'bevestiging' });
  return { req, res, adressen, oud, nieuw, mail, sms };
}

test('bij een afgewezen kanaalwissel kan de gebruiker voor beide WOZ-zaken overstappen op e-mail', async () => {
  mockWoz(3);
  const { req, res, adressen, oud, nieuw, mail, sms } = wisselWozNaarEmail(5);
  const overige = adressen.filter((item) => item !== oud);
  remoteApi
    .patch(`${basis}/digitaleadressen/woz-sms`, {
      adres: nieuw.adres,
      soortDigitaalAdres: 'email',
      verificatieDatum: nieuw.verificatieDatum,
    })
    .reply(400, { code: 'invalid' });
  const themaEmail = { ...nieuw, uuid: 'woz-email' };
  remoteApi.post(`${basis}/digitaleadressen`, nieuw).reply(201, () => {
    adressen.push(themaEmail);
    return themaEmail;
  });
  remoteApi.delete(`${basis}/digitaleadressen/woz-sms`).reply(204, () => {
    adressen.splice(adressen.indexOf(oud), 1);
    return '';
  });

  await handleSetThemaKanaalVoorkeur(req, res);
  expect(res.send.mock.calls[0][0]).toMatchObject({
    status: 'OK',
    content: {
      themaId: req.body.themaId,
      contactgegeven: {
        id: 'woz-email',
        type: 'Email',
        value: nieuw.adres,
        isVerified: true,
      },
    },
  });
  expect(adressen).toEqual([...overige, themaEmail]);
  const auth = res.locals.authProfileAndToken;
  const herladen = await fetchCommunicatievoorkeuren(
    auth,
    klantcontactBackend,
    klantcontactConfig
  );
  expect(herladen.content?.themaKanaalVoorkeuren).toEqual([
    res.send.mock.calls[0][0].content,
  ]);
  const updates = await verwerkThemaUpdates(
    auth,
    klantcontactBackend,
    klantcontactConfig,
    ['WOZ-1', 'WOZ-2'],
    { proef: true }
  );
  expect(updates.content).toEqual([]);
  expect(sms).not.toHaveBeenCalled();
  expect(mail).toHaveBeenCalledOnce();
  expect(mail).toHaveBeenCalledWith('themavoorkeurEmail', {
    emailAdres: nieuw.adres,
    personalisation: { thema: woz.omschrijving, kanaal: 'e-mail' },
  });
  expect(remoteApi.isDone()).toBe(true);
});

test.each([403, 503])(
  'een kanaalwissel met HTTP %i start geen tweede schrijfactie en stuurt geen bevestiging',
  async (code) => {
    mockWoz(1);
    const { req, res, adressen, oud, mail, sms } = wisselWozNaarEmail(
      code === 503 ? 3 : 2
    );
    remoteApi.patch(`${basis}/digitaleadressen/woz-sms`).reply(code);
    const schrijf = vi.fn();
    remoteApi
      .post(`${basis}/digitaleadressen`)
      .optionally()
      .reply(500, schrijf);
    remoteApi
      .delete(`${basis}/digitaleadressen/woz-sms`)
      .optionally()
      .reply(500, schrijf);
    await handleSetThemaKanaalVoorkeur(req, res);
    expect(res.status).toHaveBeenCalledWith(502);
    expect(adressen.filter((item) => item.referentie === wozRef)).toEqual([
      oud,
    ]);
    expect(schrijf).not.toHaveBeenCalled();
    expect(sms).not.toHaveBeenCalled();
    expect(mail).not.toHaveBeenCalled();
    expect(remoteApi.isDone()).toBe(true);
  }
);

test.each(['Email', 'Telefoonnummer'])(
  'herstelt een onderbroken wissel door alleen het gekozen WOZ-adres te behouden (%s)',
  async (kanaal) => {
    mockWoz(1);
    const { req, res, adressen, oud, nieuw, mail, sms } = wisselWozNaarEmail(3);
    const themaEmail = { ...nieuw, uuid: 'woz-email' };
    adressen.push(themaEmail);
    const kiestSms = kanaal === 'Telefoonnummer';
    oud.adres = '+31612345678';
    const gekozen = kiestSms ? oud : themaEmail;
    const verwijderen = kiestSms ? themaEmail : oud;
    req.body = { ...req.body, kanaal, value: gekozen.adres };
    remoteApi
      .delete(`${basis}/digitaleadressen/${verwijderen.uuid}`)
      .reply(204, () => {
        adressen.splice(adressen.indexOf(verwijderen), 1);
        return '';
      });
    if (kiestSms) {
      sms.mockResolvedValue({ id: 'bevestiging' });
    }
    await handleSetThemaKanaalVoorkeur(req, res);
    expect(res.send.mock.calls[0][0]).toMatchObject({
      status: 'OK',
      content: {
        contactgegeven: {
          id: gekozen.uuid,
          type: kanaal,
          value: gekozen.adres,
        },
      },
    });
    expect(adressen.filter((item) => item.referentie === wozRef)).toEqual([
      gekozen,
    ]);
    expect(mail).toHaveBeenCalledTimes(kiestSms ? 0 : 1);
    expect(sms).toHaveBeenCalledTimes(kiestSms ? 1 : 0);
    expect(remoteApi.isDone()).toBe(true);
  }
);

test('een verloren PATCH-antwoord geeft pas succes als de nieuwe voorkeur is teruggelezen', async () => {
  mockWoz(1);
  const { req, res, oud, nieuw, mail, sms } = wisselWozNaarEmail(3);
  remoteApi.patch(`${basis}/digitaleadressen/woz-sms`).reply(504, () => {
    Object.assign(oud, nieuw);
    return '';
  });
  await handleSetThemaKanaalVoorkeur(req, res);
  expect(res.send.mock.calls[0][0]).toMatchObject({
    status: 'OK',
    content: {
      contactgegeven: { id: oud.uuid, type: 'Email', value: nieuw.adres },
    },
  });
  expect(mail).toHaveBeenCalledOnce();
  expect(sms).not.toHaveBeenCalled();
  expect(remoteApi.isDone()).toBe(true);
});

test('een geweigerd nieuw themaadres laat de sms-keuze staan en stuurt geen bevestiging', async () => {
  mockWoz(1);
  const { req, res, adressen, oud, nieuw, mail, sms } = wisselWozNaarEmail(2);
  remoteApi.patch(`${basis}/digitaleadressen/woz-sms`).reply(400);
  remoteApi.post(`${basis}/digitaleadressen`, nieuw).reply(400);
  await handleSetThemaKanaalVoorkeur(req, res);
  expect(res.status).toHaveBeenCalledWith(422);
  expect(adressen.filter((item) => item.referentie === wozRef)).toEqual([oud]);
  expect(sms).not.toHaveBeenCalled();
  expect(mail).not.toHaveBeenCalled();
  expect(remoteApi.isDone()).toBe(true);
});

test.each([true, false])(
  'controleert na een mislukt DELETE-antwoord of het sms-adres al verwijderd is (%s)',
  async (weg) => {
    mockWoz(1);
    const { req, res, adressen, oud, nieuw, mail, sms } = wisselWozNaarEmail(4);
    const themaEmail = { ...nieuw, uuid: 'woz-email' };
    remoteApi.patch(`${basis}/digitaleadressen/woz-sms`).reply(422);
    remoteApi.post(`${basis}/digitaleadressen`, nieuw).reply(201, () => {
      adressen.push(themaEmail);
      return themaEmail;
    });
    remoteApi.delete(`${basis}/digitaleadressen/woz-sms`).reply(504, () => {
      if (weg) {
        adressen.splice(adressen.indexOf(oud), 1);
      }
      return '';
    });
    if (!weg) {
      remoteApi.delete(`${basis}/digitaleadressen/woz-email`).reply(204, () => {
        adressen.splice(adressen.indexOf(themaEmail), 1);
        return '';
      });
    }
    await handleSetThemaKanaalVoorkeur(req, res);
    expect(res.send.mock.calls[0][0].status).toBe(weg ? 'OK' : 'ERROR');
    expect(adressen.filter((item) => item.referentie === wozRef)).toEqual([
      weg ? themaEmail : oud,
    ]);
    expect(mail).toHaveBeenCalledTimes(weg ? 1 : 0);
    expect(sms).not.toHaveBeenCalled();
    expect(remoteApi.isDone()).toBe(true);
  }
);

test('wijzigt een bestaand WOZ-nummer met één PATCH, ook met meerdere geverifieerde profielnummers', async () => {
  const { req, res } = verzoek();
  req.body.themaId = `OPENZAAK_ZAKEN_${woz.identificatie}`;
  mockWoz(3);
  const adressen = mockPartij(4);
  const oudNummer = {
    ...nummer,
    adres: '+31687654321',
    verificatieDatum: '2025-11-15',
    isStandaardAdres: false,
  };
  const themaAdres = { ...oudNummer, uuid: 'woz', referentie: wozRef };
  adressen.unshift({ ...oudNummer, uuid: 'oud-profiel' });
  adressen.push(themaAdres, {
    ...oudNummer,
    uuid: 'parkeren',
    referentie: themaRef,
  });
  const nieuweWaarde = {
    adres: '+31612345678',
    soortDigitaalAdres: 'telefoonnummer',
    verificatieDatum: nummer.verificatieDatum,
  };
  remoteApi
    .patch(`${basis}/digitaleadressen/woz`, nieuweWaarde)
    .reply(200, () => Object.assign(themaAdres, nieuweWaarde));
  const sms = vi
    .spyOn(notifyClient!, 'verstuurSms')
    .mockResolvedValue({ id: 'bevestiging' });

  await handleSetThemaKanaalVoorkeur(req, res);
  expect(res.send.mock.calls[0][0]).toMatchObject({
    status: 'OK',
    content: {
      themaId: req.body.themaId,
      contactgegeven: {
        id: 'woz',
        value: nieuweWaarde.adres,
        isVerified: true,
      },
    },
  });
  const auth = res.locals.authProfileAndToken;
  const herladen = await fetchCommunicatievoorkeuren(
    auth,
    klantcontactBackend,
    klantcontactConfig
  );
  expect(herladen.content?.themaKanaalVoorkeuren).toEqual([
    res.send.mock.calls[0][0].content,
  ]);
  expect(adressen.find(({ uuid }) => uuid === 'parkeren')?.adres).toBe(
    oudNummer.adres
  );
  expect(adressen.find(({ uuid }) => uuid === 'oud-profiel')?.adres).toBe(
    oudNummer.adres
  );
  const updates = await verwerkThemaUpdates(
    auth,
    klantcontactBackend,
    klantcontactConfig,
    ['WOZ-1', 'WOZ-2'],
    { proef: true }
  );
  expect(updates.content).toEqual([
    { thema: woz.omschrijving, status: 'proef' },
  ]);
  expect(sms).toHaveBeenCalledOnce();
  expect(sms).toHaveBeenCalledWith('themavoorkeurSms', {
    telefoonnummer: nieuweWaarde.adres,
    personalisation: { thema: woz.omschrijving },
  });
  expect(remoteApi.isDone()).toBe(true);
});

test('bij een geweigerde wijziging wordt het bestaande themaadres niet verwijderd en gaat er geen sms uit', async () => {
  const { req, res } = verzoek();
  req.body.themaId = `OPENZAAK_ZAKEN_${woz.identificatie}`;
  mockWoz(1);
  const adressen = mockPartij(2);
  adressen.push({
    ...nummer,
    uuid: 'woz',
    referentie: wozRef,
    isStandaardAdres: false,
    adres: '+31687654321',
  });
  remoteApi
    .patch(`${basis}/digitaleadressen/woz`)
    .reply(403, { detail: 'Geweigerd' });
  const verwijderen = vi.spyOn(klantcontactBackend, 'deleteContactgegeven');
  const aanmaken = vi.spyOn(klantcontactBackend, 'createContactgegeven');
  const sms = vi.spyOn(notifyClient!, 'verstuurSms');
  await handleSetThemaKanaalVoorkeur(req, res);
  expect(res.status).toHaveBeenCalledWith(502);
  expect(res.send.mock.calls[0][0].message).toBe(
    'Wijzigen van de themavoorkeur mislukt'
  );
  expect(aanmaken).not.toHaveBeenCalled();
  expect(verwijderen).not.toHaveBeenCalled();
  expect(sms).not.toHaveBeenCalled();
  expect(remoteApi.isDone()).toBe(true);
});

test('wijzigt geen ander thema als de WOZ-referentie vlak voor de wijziging is verdwenen', async () => {
  const { res } = verzoek();
  const adressen = mockPartij(1);
  adressen.push({
    ...nummer,
    uuid: 'bestaand',
    referentie: themaRef,
    isStandaardAdres: false,
  });
  const resultaat = await klantcontactBackend.updateThemaContactgegeven!(
    res.locals.authProfileAndToken,
    'bestaand',
    { dienstverlenerNaam: 'openzaak', dienstNaam: woz.identificatie },
    'Telefoonnummer',
    '+31612345678'
  );
  expect(resultaat).toMatchObject({ status: 'ERROR', code: 409 });
  expect(remoteApi.isDone()).toBe(true);
});

test('een onbekend thema kan geen voorkeur zetten of verwijderen', async () => {
  const { req, res } = verzoek();
  mockZaken(2);
  req.body.themaId = 'OPENZAAK_ZAKEN_VREEMD';
  await handleSetThemaKanaalVoorkeur(req, res);
  await handleDeleteThemaKanaalVoorkeur(req, res);
  expect(res.status).toHaveBeenNthCalledWith(1, 400);
  expect(res.status).toHaveBeenNthCalledWith(2, 400);
  expect(remoteApi.isDone()).toBe(true);
});

test('bij uitval van OpenZaak kan een themakeuze niet worden gewijzigd', async () => {
  const { req, res } = verzoek();
  remoteApi.get('/zaken/api/v1/zaken').query(true).times(2).reply(503);
  await handleSetThemaKanaalVoorkeur(req, res);
  await handleDeleteThemaKanaalVoorkeur(req, res);
  expect(res.status).toHaveBeenNthCalledWith(1, 503);
  expect(res.status).toHaveBeenNthCalledWith(2, 503);
  expect(remoteApi.isDone()).toBe(true);
});

test('bundelt wijzigingen van twee zaken in één themasms en slaat het thema zonder sms-keuze over', async () => {
  const { res } = verzoek();
  const zaken = mockZaken(2);
  // Ook als de tweede zaak net is afgesloten moet de laatste status meetellen.
  Object.assign(zaken[1], { einddatum: '2026-01-31' });
  const adressen = mockPartij(2);
  adressen.push({
    ...nummer,
    uuid: 'thema',
    isStandaardAdres: false,
    referentie: themaRef,
    adres: '+31612345678',
  });
  const sms = vi.spyOn(notifyClient!, 'verstuurSms');
  const batch = ['ZAAK-1', 'ZAAK-2', 'ZAAK-2', 'ZAAK-3'];
  const auth = res.locals.authProfileAndToken;
  const proef = await verwerkThemaUpdates(
    auth,
    klantcontactBackend,
    klantcontactConfig,
    batch,
    { proef: true }
  );
  expect(proef.content).toEqual([{ thema: 'Parkeren', status: 'proef' }]);
  expect(sms).not.toHaveBeenCalled();

  remoteApi
    .post('/v2/notifications/sms', {
      phone_number: '+31612345678',
      template_id: '77777777-7777-4777-8777-777777777777',
      personalisation: { thema: 'Parkeren' },
    })
    .reply(201, { id: 'update' });
  const resultaat = await verwerkThemaUpdates(
    auth,
    klantcontactBackend,
    klantcontactConfig,
    batch,
    { proef: false, client: notifyClient! }
  );
  expect(resultaat.content).toEqual([
    { thema: 'Parkeren', status: 'aangeboden' },
  ]);
  expect(sms).toHaveBeenCalledOnce();
  expect(remoteApi.isDone()).toBe(true);
});

test('zonder geverifieerd profielnummer geven oude zaakadressen en een themaadres geen toestemming voor sms', async () => {
  const { res } = verzoek();
  mockZaken(1, true);
  const adressen = mockPartij(1);
  adressen.shift();
  adressen.push({
    ...nummer,
    uuid: 'thema',
    isStandaardAdres: false,
    referentie: themaRef,
  });
  const sms = vi.spyOn(notifyClient!, 'verstuurSms');
  const resultaat = await verwerkThemaUpdates(
    res.locals.authProfileAndToken,
    klantcontactBackend,
    klantcontactConfig,
    ['ZAAK-1'],
    { proef: false, client: notifyClient! }
  );
  expect(resultaat.content).toEqual([]);
  expect(sms).not.toHaveBeenCalled();
  expect(remoteApi.isDone()).toBe(true);
});

test('weigert de hele groep bij een zaak van iemand anders', async () => {
  const { res } = verzoek();
  mockZaken(1, true);
  const sms = vi.spyOn(notifyClient!, 'verstuurSms');
  const resultaat = await verwerkThemaUpdates(
    res.locals.authProfileAndToken,
    klantcontactBackend,
    klantcontactConfig,
    ['ZAAK-1', 'ZAAK-4'],
    { proef: false, client: notifyClient! }
  );
  expect(resultaat).toMatchObject({ status: 'ERROR', code: 400 });
  expect(sms).not.toHaveBeenCalled();
  expect(remoteApi.isDone()).toBe(true);
});
