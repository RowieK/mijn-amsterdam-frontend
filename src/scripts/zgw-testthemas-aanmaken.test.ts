import type { ReplyFnContext } from 'nock';

import { forTesting } from './zgw-testthemas-aanmaken.ts';
import { getOpenZaakConfig } from '../server/services/openzaak/openzaak-service-config.ts';
import type { RolSource } from '../server/services/openzaak/openzaak-types.ts';
import { remoteApiHost } from '../testing/setup.ts';
import { remoteApi } from '../testing/utils.ts';

const { TEST_THEMAS, checkInvoer, kiesCatalogus, maakPlan, voerPlanUit } =
  forTesting;

const ZAKEN_PATH = '/zaken/api/v1';
const CATALOGI_PATH = '/catalogi/api/v1';
const BSN = '999990019';
const BRONORGANISATIE = '123456782';
const config = getOpenZaakConfig() as Required<
  ReturnType<typeof getOpenZaakConfig>
>;

const CATALOGUS = {
  url: `${remoteApiHost}${CATALOGI_PATH}/catalogussen/catalogus-1`,
  naam: 'Testcatalogus',
  domein: 'TEST',
};
const [THEMA, TWEEDE_THEMA] = TEST_THEMAS;
const ZAAKTYPE = `${remoteApiHost}${CATALOGI_PATH}/zaaktypen/zaaktype-1`;
const ROLTYPE = {
  url: `${remoteApiHost}${CATALOGI_PATH}/roltypen/roltype-1`,
  zaaktype: ZAAKTYPE,
  omschrijving: THEMA.initiator,
  omschrijvingGeneriek: 'initiator',
};

function paginated<T>(results: T[]) {
  return { count: results.length, next: null, previous: null, results };
}

function getZaak(
  identificatie: string,
  omschrijving = `Zaak ${identificatie}`
) {
  const rol: RolSource = {
    url: `${remoteApiHost}${ZAKEN_PATH}/rollen/${identificatie}`,
    zaak: `${remoteApiHost}${ZAKEN_PATH}/zaken/${identificatie}`,
    betrokkeneType: 'natuurlijk_persoon',
    omschrijvingGeneriek: 'initiator',
    betrokkeneIdentificatie: { inpBsn: BSN },
  };

  return {
    url: `${remoteApiHost}${ZAKEN_PATH}/zaken/${identificatie}`,
    uuid: identificatie,
    identificatie,
    bronorganisatie: BRONORGANISATIE,
    zaaktype: ZAAKTYPE,
    omschrijving,
    startdatum: '2026-03-01',
    einddatum: null,
    _expand: { rollen: [rol] },
  };
}

function mockZakenVanGebruiker(zaken: ReturnType<typeof getZaak>[]) {
  remoteApi
    .get(`${ZAKEN_PATH}/zaken`)
    .query({
      bronorganisatie: BRONORGANISATIE,
      rol__betrokkeneIdentificatie__natuurlijkPersoon__inpBsn: BSN,
      rol__omschrijvingGeneriek: 'initiator',
      expand: 'rollen',
    })
    .reply(200, paginated(zaken));
}

function mockZaaktypen(
  identificatie: string,
  zaaktypen: { url: string; concept: boolean; beginGeldigheid: string }[]
) {
  remoteApi
    .get(`${CATALOGI_PATH}/zaaktypen`)
    .query({ catalogus: CATALOGUS.url, identificatie, status: 'alles' })
    .reply(200, paginated(zaaktypen));
}

// Legt de bodies van alle schrijfaanroepen op een pad vast, zodat de test de payload kan controleren.
function mockPost(
  path: string,
  antwoorden: object[],
  status = 201
): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [];
  remoteApi
    .post(path)
    .times(antwoorden.length)
    .reply(function (this: ReplyFnContext, _uri, requestBody) {
      bodies.push(requestBody as Record<string, unknown>);
      return [status, antwoorden[bodies.length - 1]];
    });
  return bodies;
}

// Het concept met de typen eronder.
function mockConcept() {
  return {
    zaaktype: mockPost(`${CATALOGI_PATH}/zaaktypen`, [
      { url: ZAAKTYPE, identificatie: THEMA.identificatie, concept: true },
    ]),
    roltype: mockPost(`${CATALOGI_PATH}/roltypen`, [ROLTYPE]),
    statustypen: mockPost(`${CATALOGI_PATH}/statustypen`, [{}, {}, {}]),
    resultaattype: mockPost(`${CATALOGI_PATH}/resultaattypen`, [{}]),
  };
}

function mockVerwijderConcept() {
  let verwijderd = false;
  remoteApi.delete(`${CATALOGI_PATH}/zaaktypen/zaaktype-1`).reply(() => {
    verwijderd = true;
    return [204];
  });
  return () => verwijderd;
}

function getPlan(
  themas: {
    thema: (typeof TEST_THEMAS)[number];
    zaaktype:
      | { soort: 'aanmaken' }
      | { soort: 'bestaat'; url: string; concept: boolean };
    zaken?: { omschrijving: string; bestaat: boolean }[];
  }[]
) {
  return {
    bsn: BSN,
    catalogus: CATALOGUS,
    themas: themas.map(({ thema, zaaktype, zaken }) => ({
      thema,
      zaaktype,
      zaken:
        zaken ??
        thema.zaken.map((omschrijving) => ({ omschrijving, bestaat: false })),
    })),
  };
}

describe('zgw-testthemas-aanmaken', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('TEST_THEMAS', () => {
    test('blijven binnen de lengtes van de Catalogi API en hebben een eigen identificatie', () => {
      TEST_THEMAS.forEach((thema) => {
        expect(thema.identificatie).toMatch(/^MA-TEST-/);
        expect(thema.identificatie.length).toBeLessThanOrEqual(50);
        expect(thema.omschrijving.length).toBeLessThanOrEqual(80);
        expect(thema.handelingInitiator.length).toBeLessThanOrEqual(20);
        expect(thema.initiator.length).toBeLessThanOrEqual(20);
        thema.zaken.forEach((zaak) =>
          expect(zaak.length).toBeLessThanOrEqual(80)
        );
      });
      expect(
        new Set(TEST_THEMAS.map(({ identificatie }) => identificatie)).size
      ).toBe(TEST_THEMAS.length);
    });
  });

  describe('checkInvoer', () => {
    test('accepteert een BSN, met of zonder catalogus van hetzelfde Open Zaak', () => {
      expect(checkInvoer({ bsn: BSN }, config.url)).toEqual([]);
      expect(
        checkInvoer({ bsn: BSN, catalogus: CATALOGUS.url }, config.url)
      ).toEqual([]);
    });

    test.each([
      [{}, '--bsn ontbreekt'],
      [{ bsn: '999993653' }, 'producttests van de OMC'],
      [{ bsn: BSN, catalogus: 'catalogus-1' }, 'URL van een catalogus'],
      [
        {
          bsn: BSN,
          catalogus:
            'https://elders.example.org/catalogi/api/v1/catalogussen/1',
        },
        'hetzelfde Open Zaak',
      ],
    ])('weigert %o', (invoer, melding) => {
      expect(checkInvoer(invoer, config.url)).toEqual([
        expect.stringContaining(melding),
      ]);
    });
  });

  describe('kiesCatalogus', () => {
    test('neemt de enige catalogus', async () => {
      remoteApi
        .get(`${CATALOGI_PATH}/catalogussen`)
        .reply(200, paginated([CATALOGUS]));

      expect(await kiesCatalogus(config)).toEqual(CATALOGUS);
    });

    test('geeft alle catalogussen als er meer zijn', async () => {
      const andere = {
        ...CATALOGUS,
        url: `${CATALOGUS.url}-2`,
        naam: 'Andere',
      };
      remoteApi
        .get(`${CATALOGI_PATH}/catalogussen`)
        .reply(200, paginated([CATALOGUS, andere]));

      expect(await kiesCatalogus(config)).toEqual([CATALOGUS, andere]);
    });
  });

  describe('maakPlan', () => {
    test('plant een nieuw zaaktype en slaat een open zaak met dezelfde omschrijving over', async () => {
      mockZakenVanGebruiker([getZaak('ZAAK-1', THEMA.zaken[0])]);
      mockZaaktypen(THEMA.identificatie, []);

      const plan = await maakPlan(config, {
        bsn: BSN,
        catalogus: CATALOGUS,
        themas: [THEMA],
      });

      expect(plan.themas).toEqual([
        {
          thema: THEMA,
          zaaktype: { soort: 'aanmaken' },
          zaken: [
            { omschrijving: THEMA.zaken[0], bestaat: true },
            { omschrijving: THEMA.zaken[1], bestaat: false },
          ],
        },
      ]);
    });

    test('gebruikt een gepubliceerd zaaktype, en anders het nieuwste concept', async () => {
      mockZakenVanGebruiker([]);
      mockZaaktypen(THEMA.identificatie, [
        {
          url: `${ZAAKTYPE}-concept`,
          concept: true,
          beginGeldigheid: '2026-11-25',
        },
        { url: ZAAKTYPE, concept: false, beginGeldigheid: '2026-11-01' },
      ]);
      mockZaaktypen(TWEEDE_THEMA.identificatie, [
        {
          url: `${ZAAKTYPE}-oud`,
          concept: true,
          beginGeldigheid: '2026-11-01',
        },
        { url: `${ZAAKTYPE}-2`, concept: true, beginGeldigheid: '2026-11-25' },
      ]);

      const plan = await maakPlan(config, {
        bsn: BSN,
        catalogus: CATALOGUS,
        themas: [THEMA, TWEEDE_THEMA],
      });

      expect(plan.themas.map(({ zaaktype }) => zaaktype)).toEqual([
        { soort: 'bestaat', url: ZAAKTYPE, concept: false },
        { soort: 'bestaat', url: `${ZAAKTYPE}-2`, concept: true },
      ]);
    });
  });

  describe('voerPlanUit', () => {
    // Een aanroep zonder mock (bijvoorbeeld om te publiceren) geeft een fout, dus `fouten` blijft dan niet leeg.
    test('maakt het zaaktype als concept en maakt de zaken aan, zonder te publiceren', async () => {
      const concept = mockConcept();
      const zaakBodies = mockPost(`${ZAKEN_PATH}/zaken`, [
        getZaak('ZAAK-NIEUW-1'),
        getZaak('ZAAK-NIEUW-2'),
      ]);
      const rolBodies = mockPost(`${ZAKEN_PATH}/rollen`, [{}, {}]);

      expect(
        await voerPlanUit(
          config,
          getPlan([{ thema: THEMA, zaaktype: { soort: 'aanmaken' } }])
        )
      ).toEqual({ aangemaakt: ['ZAAK-NIEUW-1', 'ZAAK-NIEUW-2'], fouten: [] });

      expect(concept.zaaktype[0]).toMatchObject({
        identificatie: THEMA.identificatie,
        omschrijving: THEMA.omschrijving,
        catalogus: CATALOGUS.url,
        vertrouwelijkheidaanduiding: 'openbaar',
        selectielijstProcestype: expect.stringContaining('/procestypen/'),
        beginGeldigheid: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      expect(concept.roltype[0]).toEqual({
        zaaktype: ZAAKTYPE,
        omschrijving: THEMA.initiator,
        omschrijvingGeneriek: 'initiator',
      });
      expect(
        concept.statustypen.map(({ volgnummer, omschrijving }) => [
          volgnummer,
          omschrijving,
        ])
      ).toEqual([
        [1, 'Ontvangen'],
        [2, 'In behandeling'],
        [3, 'Afgehandeld'],
      ]);
      expect(concept.resultaattype[0]).toMatchObject({
        zaaktype: ZAAKTYPE,
        selectielijstklasse: expect.stringContaining('/resultaten/'),
        brondatumArchiefprocedure: { afleidingswijze: 'afgehandeld' },
      });
      expect(zaakBodies.map(({ omschrijving }) => omschrijving)).toEqual(
        THEMA.zaken
      );
      expect(zaakBodies[0]).toMatchObject({
        zaaktype: ZAAKTYPE,
        toelichting: expect.stringContaining('zgw:testthemas-aanmaken'),
      });
      expect(rolBodies[0]).toMatchObject({
        roltype: ROLTYPE.url,
        betrokkeneIdentificatie: { inpBsn: BSN },
      });
    });

    test('verwijdert het concept als een type eronder niet aangemaakt kan worden, en stopt', async () => {
      mockPost(`${CATALOGI_PATH}/zaaktypen`, [
        { url: ZAAKTYPE, identificatie: THEMA.identificatie, concept: true },
      ]);
      remoteApi
        .post(`${CATALOGI_PATH}/roltypen`)
        .reply(400, { code: 'invalid', detail: 'Ongeldige invoer' });
      const isVerwijderd = mockVerwijderConcept();

      const { aangemaakt, fouten } = await voerPlanUit(
        config,
        getPlan([
          { thema: THEMA, zaaktype: { soort: 'aanmaken' } },
          { thema: TWEEDE_THEMA, zaaktype: { soort: 'aanmaken' } },
        ])
      );

      expect(isVerwijderd()).toBe(true);
      expect(aangemaakt).toEqual([]);
      expect(fouten).toEqual([
        expect.stringMatching(
          /POST \/catalogi\/api\/v1\/roltypen: HTTP 400.*Het concept is weer verwijderd/
        ),
      ]);
    });

    test('gebruikt het roltype van een bestaand zaaktype en maakt alleen ontbrekende zaken aan', async () => {
      remoteApi
        .get(`${CATALOGI_PATH}/roltypen`)
        .query({
          zaaktype: ZAAKTYPE,
          omschrijvingGeneriek: 'initiator',
          status: 'alles',
        })
        .reply(200, paginated([ROLTYPE]));
      const zaakBodies = mockPost(`${ZAKEN_PATH}/zaken`, [
        getZaak('ZAAK-NIEUW-1'),
      ]);
      mockPost(`${ZAKEN_PATH}/rollen`, [{}]);

      expect(
        await voerPlanUit(
          config,
          getPlan([
            {
              thema: THEMA,
              zaaktype: { soort: 'bestaat', url: ZAAKTYPE, concept: true },
              zaken: [
                { omschrijving: THEMA.zaken[0], bestaat: true },
                { omschrijving: THEMA.zaken[1], bestaat: false },
              ],
            },
          ])
        )
      ).toEqual({ aangemaakt: ['ZAAK-NIEUW-1'], fouten: [] });

      expect(zaakBodies).toEqual([
        expect.objectContaining({ omschrijving: THEMA.zaken[1] }),
      ]);
    });
  });
});
