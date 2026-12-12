import { expect, test, vi } from 'vitest';

import type { GemeenteKlantcontactConfig } from './klantcontact-backend-types.ts';
import { setThemaKanaalVoorkeur } from './klantcontact-communicatievoorkeuren.ts';
import {
  getThemaKanaalVoorkeuren,
  zaakIdentificatieAlsReferentie,
} from './klantcontact-helpers.ts';
import type {
  DigitaalAdresPayloadSource,
  DigitaalAdresSource,
} from './klantcontact-openklant-types.ts';
import { createOpenKlantBackend } from './klantcontact-openklant.ts';
import { getKlantcontactConfigVoorZaken } from './klantcontact-service-config.ts';
import { remoteApiHost } from '../../../testing/setup.ts';
import { getAuthProfileAndToken, remoteApi } from '../../../testing/utils.ts';
import { createNotifyNlClient } from '../notifynl/notifynl-client.ts';

const notifyConfig = {
  baseUrl: remoteApiHost,
  apiKey:
    'test-44444444-4444-4444-8444-444444444444-55555555-5555-4555-8555-555555555555',
};

function mockThemaOpslag(aantalOphaalverzoeken: number) {
  const themaId = 'OPENZAAK_ZAKEN_TEST';
  const emailAdres = 'thema@example.org';
  const bsn = '999990019';
  const basispad = '/klantinteracties/api/v1';
  const basisUrl = `${remoteApiHost}${basispad}`;
  const partijId = 'e7598ea9-5fd3-4645-8e45-7d08f28d49eb';
  const partij = { uuid: partijId, url: `${basisUrl}/partijen/${partijId}` };
  const standaardAdresId = '11111111-1111-4111-8111-111111111111';
  const adressen: DigitaalAdresSource[] = [
    {
      uuid: standaardAdresId,
      url: `${basisUrl}/digitaleadressen/${standaardAdresId}`,
      verstrektDoorPartij: partij,
      soortDigitaalAdres: 'email',
      adres: emailAdres,
      isStandaardAdres: true,
      verificatieDatum: '2026-01-31',
    },
  ];
  const auth = getAuthProfileAndToken();
  const authProfileAndToken = {
    ...auth,
    profile: { ...auth.profile, id: bsn },
  };
  const basisConfig: GemeenteKlantcontactConfig = {
    profielservice: {},
    openKlant: { url: `${basisUrl}/`, token: 'test-openklant-token' },
    zaakVoorkeur: {
      referentie: zaakIdentificatieAlsReferentie,
      kanalen: ['Email', 'Telefoonnummer'],
    },
    themaVoorkeurUitOpenZaak: true,
  };
  const config = getKlantcontactConfigVoorZaken(basisConfig, [
    {
      zaakIdentificatie: 'ZAAK-1',
      omschrijving: 'Melding',
      zaaktype: { identificatie: 'TEST', omschrijving: 'Testthema' },
    },
    {
      zaakIdentificatie: 'ZAAK-2',
      omschrijving: 'Andere melding',
      zaaktype: { identificatie: 'TEST', omschrijving: 'Testthema' },
    },
  ]);

  remoteApi
    .get(`${basispad}/partijen`)
    .query({
      partijIdentificator__objectId: bsn,
      partijIdentificator__codeObjecttype: 'natuurlijk_persoon',
      partijIdentificator__codeSoortObjectId: 'bsn',
      expand: 'digitaleAdressen',
    })
    .times(aantalOphaalverzoeken)
    .reply(200, () => ({
      count: 1,
      next: null,
      previous: null,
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
  function mockAdresOpslaan(uuid: string) {
    remoteApi.post(`${basispad}/digitaleadressen`).reply(201, (_uri, body) => {
      const adres = {
        ...(body as DigitaalAdresPayloadSource),
        uuid,
        url: `${basisUrl}/digitaleadressen/${uuid}`,
      };
      adressen.push(adres);
      return adres;
    });
  }

  return {
    adressen,
    authProfileAndToken,
    basisConfig,
    basispad,
    basisUrl,
    config,
    emailAdres,
    mockAdresOpslaan,
    standaardAdresId,
    themaId,
  };
}

test('bewaart de e-mailvoorkeur in OpenKlant en stuurt één NotifyNL-mail voor het thema', async () => {
  const {
    adressen,
    authProfileAndToken,
    basisConfig,
    config,
    emailAdres,
    mockAdresOpslaan,
    standaardAdresId,
    themaId,
  } = mockThemaOpslag(5);
  const themaAdresId = '22222222-2222-4222-8222-222222222222';
  mockAdresOpslaan(themaAdresId);

  const templateId = '33333333-3333-4333-8333-333333333333';
  const notifyClient = createNotifyNlClient(notifyConfig, {
    themavoorkeurEmail: templateId,
  });
  const verstuurEmail = vi.spyOn(notifyClient, 'verstuurEmail');
  const verstuurSms = vi.spyOn(notifyClient, 'verstuurSms');
  let voorkeurWasOpgeslagenBijVerzending = false;
  remoteApi
    .post('/v2/notifications/email', {
      email_address: emailAdres,
      template_id: templateId,
      personalisation: { thema: 'Testthema', kanaal: 'e-mail' },
    })
    .reply(201, () => {
      voorkeurWasOpgeslagenBijVerzending = adressen.some(
        ({ uuid }) => uuid === themaAdresId
      );
      return { id: 'thema-bevestiging' };
    });

  const backend = createOpenKlantBackend(basisConfig);
  const keuze = { themaId, kanaal: 'Email' as const, value: emailAdres };
  const opgeslagen = await setThemaKanaalVoorkeur(
    authProfileAndToken,
    backend,
    config,
    keuze,
    notifyClient
  );
  expect(opgeslagen.status).toBe('OK');
  expect(voorkeurWasOpgeslagenBijVerzending).toBe(true);
  expect(adressen[1]).toMatchObject({
    isStandaardAdres: false,
    referentie: expect.stringMatching(/^THEMA_[A-Za-z0-9_-]{43}$/),
  });

  const opnieuwOpgehaald = await createOpenKlantBackend(
    basisConfig
  ).fetchContactgegevens(authProfileAndToken, config.themaVoorkeur);
  expect(opnieuwOpgehaald.status).toBe('OK');
  expect(opnieuwOpgehaald.content).toHaveLength(2);
  expect(getThemaKanaalVoorkeuren(config, opnieuwOpgehaald)).toEqual([
    {
      themaId,
      contactgegeven: expect.objectContaining({
        id: themaAdresId,
        type: 'Email',
        value: emailAdres,
      }),
    },
  ]);

  const herhaald = await setThemaKanaalVoorkeur(
    authProfileAndToken,
    backend,
    config,
    keuze,
    notifyClient
  );
  expect(herhaald).toEqual(opgeslagen);
  expect(adressen).toHaveLength(2);
  expect(verstuurEmail).toHaveBeenCalledTimes(1);
  expect(verstuurSms).not.toHaveBeenCalled();

  const opgehaaldZonderThema =
    await backend.fetchContactgegevens(authProfileAndToken);
  expect(opgehaaldZonderThema.status).toBe('OK');
  expect(opgehaaldZonderThema.content).toEqual([
    expect.objectContaining({ id: standaardAdresId, isDefault: true }),
  ]);
  expect(remoteApi.isDone()).toBe(true);
});

test.each([
  {
    resultaat: 'een geslaagde verzending',
    status: 201,
    antwoord: { id: 'thema-sms' },
  },
  {
    resultaat: 'een geweigerde sms',
    status: 400,
    antwoord: { errors: [{ message: 'Testfout' }] },
  },
])(
  'bewaart de sms-voorkeur en vraagt één themasms aan bij $resultaat',
  async ({ status, antwoord }) => {
    const {
      adressen,
      authProfileAndToken,
      basisConfig,
      basispad,
      basisUrl,
      config,
      emailAdres,
      mockAdresOpslaan,
      standaardAdresId,
      themaId,
    } = mockThemaOpslag(7);
    const mobielNummer = '06 1234 5678';
    const standaardMobielId = '22222222-2222-4222-8222-222222222222';
    const themaEmailId = '33333333-3333-4333-8333-333333333333';
    const themaSmsId = '44444444-4444-4444-8444-444444444444';

    adressen.push({
      ...adressen[0],
      uuid: standaardMobielId,
      url: `${basisUrl}/digitaleadressen/${standaardMobielId}`,
      adres: mobielNummer,
      soortDigitaalAdres: 'telefoonnummer',
    });
    mockAdresOpslaan(themaEmailId);
    mockAdresOpslaan(themaSmsId);
    remoteApi
      .delete(`${basispad}/digitaleadressen/${themaEmailId}`)
      .reply(204, () => {
        const index = adressen.findIndex(({ uuid }) => uuid === themaEmailId);
        adressen.splice(index, 1);
        return '';
      });

    const templateId = '66666666-6666-4666-8666-666666666666';
    const notifyClient = createNotifyNlClient(notifyConfig, {
      themavoorkeurSms: templateId,
    });
    const verstuurSms = vi.spyOn(notifyClient, 'verstuurSms');
    const verstuurEmail = vi.spyOn(notifyClient, 'verstuurEmail');
    let voorkeurWasVervangenBijVerzending = false;
    remoteApi
      .post('/v2/notifications/sms', {
        phone_number: '+31612345678',
        template_id: templateId,
        personalisation: { thema: 'Testthema' },
      })
      .reply(status, () => {
        voorkeurWasVervangenBijVerzending =
          adressen.some(({ uuid }) => uuid === themaSmsId) &&
          !adressen.some(({ uuid }) => uuid === themaEmailId);
        return antwoord;
      });

    const backend = createOpenKlantBackend(basisConfig);
    const opgeslagenEmail = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      { themaId, kanaal: 'Email', value: emailAdres }
    );
    expect(opgeslagenEmail.status).toBe('OK');

    const keuze = {
      themaId,
      kanaal: 'Telefoonnummer' as const,
      value: mobielNummer,
    };
    const opgeslagenSms = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      keuze,
      notifyClient
    );
    expect(opgeslagenSms.status).toBe('OK');
    expect(voorkeurWasVervangenBijVerzending).toBe(true);
    expect(adressen.map(({ uuid }) => uuid)).toEqual([
      standaardAdresId,
      standaardMobielId,
      themaSmsId,
    ]);

    const opnieuwOpgehaald = await createOpenKlantBackend(
      basisConfig
    ).fetchContactgegevens(authProfileAndToken, config.themaVoorkeur);
    expect(getThemaKanaalVoorkeuren(config, opnieuwOpgehaald)).toEqual([
      {
        themaId,
        contactgegeven: expect.objectContaining({
          id: themaSmsId,
          type: 'Telefoonnummer',
          value: '+31612345678',
          isVerified: true,
        }),
      },
    ]);

    const herhaald = await setThemaKanaalVoorkeur(
      authProfileAndToken,
      backend,
      config,
      keuze,
      notifyClient
    );
    expect(herhaald).toEqual(opgeslagenSms);
    expect(verstuurSms).toHaveBeenCalledTimes(1);
    expect(verstuurEmail).not.toHaveBeenCalled();
    expect(remoteApi.isDone()).toBe(true);
  }
);
