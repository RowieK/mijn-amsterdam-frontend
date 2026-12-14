import { expect, test } from 'vitest';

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

test('leest een opgeslagen e-mailvoorkeur voor hetzelfde thema terug uit OpenKlant', async () => {
  const themaId = 'OPENZAAK_ZAKEN_TEST';
  const emailAdres = 'thema@example.org';
  const bsn = '999990019';
  const basispad = '/klantinteracties/api/v1';
  const basisUrl = `${remoteApiHost}${basispad}`;
  const partijId = 'e7598ea9-5fd3-4645-8e45-7d08f28d49eb';
  const partij = { uuid: partijId, url: `${basisUrl}/partijen/${partijId}` };
  const standaardAdresId = '11111111-1111-4111-8111-111111111111';
  const themaAdresId = '22222222-2222-4222-8222-222222222222';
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
      kanalen: ['Email'],
    },
    themaVoorkeurUitOpenZaak: true,
  };
  const config = getKlantcontactConfigVoorZaken(basisConfig, [
    {
      zaakIdentificatie: 'ZAAK-1',
      omschrijving: 'Melding',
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
    .times(4)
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
  remoteApi.post(`${basispad}/digitaleadressen`).reply(201, (_uri, body) => {
    const adres = {
      ...(body as DigitaalAdresPayloadSource),
      uuid: themaAdresId,
      url: `${basisUrl}/digitaleadressen/${themaAdresId}`,
    };
    adressen.push(adres);
    return adres;
  });

  const backend = createOpenKlantBackend(basisConfig);
  const opgeslagen = await setThemaKanaalVoorkeur(
    authProfileAndToken,
    backend,
    config,
    { themaId, kanaal: 'Email', value: emailAdres }
  );
  expect(opgeslagen.status).toBe('OK');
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

  const opgehaaldZonderThema =
    await backend.fetchContactgegevens(authProfileAndToken);
  expect(opgehaaldZonderThema.status).toBe('OK');
  expect(opgehaaldZonderThema.content).toEqual([
    expect.objectContaining({ id: standaardAdresId, isDefault: true }),
  ]);
});
