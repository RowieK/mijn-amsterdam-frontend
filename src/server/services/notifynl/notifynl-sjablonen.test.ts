import { SJABLONEN, leesSjablonen } from './notifynl-sjablonen.ts';

// Verzonnen waarden, dit zijn niet de echte sjablonen.
const EMAIL_ID = '5412df4f-4840-4d35-820f-a613b2003e9f';
const SMS_ID = '9b1c2e7a-3d54-4f60-8a1e-0c7d5e2f4a11';
const VERWIJDERD_EMAIL_ID = '5952bc18-24e9-43a1-a472-fb2b99b837a2';
const THEMA_EMAIL_ID = '1c8afd13-9fd0-4d5d-bd17-7d859065886e';
const THEMA_UPDATE_SMS_ID = 'e95d8f6b-3ca4-447c-8942-b290aa4b71a3';
const THEMA_SMS_ID = '6b3a0c43-efaf-4e1b-82a6-914622672fc1';
const THEMA_VERWIJDERD_EMAIL_ID = '9d262dad-0fcd-4b18-a53a-1fc8503627b8';
const CONTACT_TOEGEVOEGD_EMAIL_ID = '31fe3de8-1238-4bf9-a7ba-4ea5a4395aea';
const CONTACT_VERWIJDERD_EMAIL_ID = 'dca0f9e0-fb56-4359-ae56-661dfb02ab88';
const VERIFICATIE_SMS_ID = '6f0e8c3d-2b41-4a7e-9d15-3c8a7e1b5f20';
const VERIFICATIE_EMAIL_ID = '2a7d4b91-5e3c-4c68-b0f2-8d1e6a9c3b57';

const volledigeEnv = {
  BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS: SMS_ID,
  BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_VERWIJDERD_EMAIL: VERWIJDERD_EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_EMAIL: THEMA_EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_SMS: THEMA_SMS_ID,
  BFF_NOTIFYNL_TEMPLATE_THEMAUPDATE_SMS: THEMA_UPDATE_SMS_ID,
  BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_VERWIJDERD_EMAIL:
    THEMA_VERWIJDERD_EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_CONTACTGEGEVEN_TOEGEVOEGD_EMAIL:
    CONTACT_TOEGEVOEGD_EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_CONTACTGEGEVEN_VERWIJDERD_EMAIL:
    CONTACT_VERWIJDERD_EMAIL_ID,
  BFF_NOTIFYNL_TEMPLATE_VERIFICATIE_SMS: VERIFICATIE_SMS_ID,
  BFF_NOTIFYNL_TEMPLATE_VERIFICATIE_EMAIL: VERIFICATIE_EMAIL_ID,
};

describe('leesSjablonen', () => {
  test('geeft elke gebeurtenis een eigen template-id uit een eigen variabele', () => {
    const { sjablonen, problemen } = leesSjablonen(volledigeEnv);

    expect(sjablonen.zaakvoorkeurEmail).toBe(EMAIL_ID);
    expect(sjablonen.zaakvoorkeurSms).toBe(SMS_ID);
    expect(sjablonen.zaakvoorkeurVerwijderdEmail).toBe(VERWIJDERD_EMAIL_ID);
    expect(sjablonen.themavoorkeurEmail).toBe(THEMA_EMAIL_ID);
    expect(sjablonen.themavoorkeurSms).toBe(THEMA_SMS_ID);
    expect(sjablonen.themaUpdateSms).toBe(THEMA_UPDATE_SMS_ID);
    expect(sjablonen.themavoorkeurVerwijderdEmail).toBe(
      THEMA_VERWIJDERD_EMAIL_ID
    );
    expect(sjablonen.contactgegevenToegevoegdEmail).toBe(
      CONTACT_TOEGEVOEGD_EMAIL_ID
    );
    expect(sjablonen.contactgegevenVerwijderdEmail).toBe(
      CONTACT_VERWIJDERD_EMAIL_ID
    );
    expect(sjablonen.verificatieSms).toBe(VERIFICATIE_SMS_ID);
    expect(sjablonen.verificatieEmail).toBe(VERIFICATIE_EMAIL_ID);
    expect(problemen).toEqual([]);
  });

  test('gebruikt voor elke gebeurtenis een andere variabele', () => {
    const namen = Object.values(SJABLONEN).map(({ envNaam }) => envNaam);

    expect(new Set(namen).size).toBe(namen.length);
  });

  test('meldt een ontbrekende variabele met de gebeurtenis en de naam van de variabele', () => {
    const { sjablonen, problemen } = leesSjablonen({
      ...volledigeEnv,
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS: undefined,
    });

    expect(sjablonen.zaakvoorkeurSms).toBeUndefined();
    expect(problemen).toEqual([
      expect.stringContaining('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS'),
    ]);
    expect(problemen[0]).toContain('zaakvoorkeurSms');
  });

  test('laat een goed sjabloon bruikbaar als een ander sjabloon ontbreekt', () => {
    const { sjablonen } = leesSjablonen({
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: EMAIL_ID,
    });

    expect(sjablonen.zaakvoorkeurEmail).toBe(EMAIL_ID);
  });

  test('weigert een template-id dat geen UUID is, zonder de waarde te noemen', () => {
    // Een verkeerd geplakte waarde kan een sleutel zijn, dus die hoort niet in een melding of log.
    const verkeerd = 'geheime-waarde-die-geen-uuid-is';
    const { sjablonen, problemen } = leesSjablonen({
      ...volledigeEnv,
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS: verkeerd,
    });

    expect(sjablonen.zaakvoorkeurSms).toBeUndefined();
    expect(problemen).toHaveLength(1);
    expect(problemen[0]).toContain('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS');
    expect(problemen[0]).not.toContain(verkeerd);
  });

  test('behandelt een lege variabele als ontbrekend', () => {
    const { problemen } = leesSjablonen({
      ...volledigeEnv,
      BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL: '  ',
    });

    expect(problemen).toEqual([
      expect.stringContaining('BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL'),
    ]);
  });
});
