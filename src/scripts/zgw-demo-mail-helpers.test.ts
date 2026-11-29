import {
  checkDemoMailInvoer,
  kiesEmailAdresVoorZaak,
} from './zgw-demo-mail-helpers.ts';
import { OMC_PRODUCTTEST_BSN } from './zgw-script-helpers.ts';
import type { ContactgegevenSource } from '../server/services/klantcontact/klantcontact-profieldienst-types.ts';

function getContactgegeven(
  overrides: Partial<ContactgegevenSource> = {}
): ContactgegevenSource {
  return {
    id: '1',
    type: 'Email',
    waarde: 'standaard@example.nl',
    isGeverifieerd: true,
    isDefault: true,
    referentie: null,
    createdAt: null,
    lastUpdated: null,
    scopes: [],
    ...overrides,
  };
}

describe('kiesEmailAdresVoorZaak', () => {
  test('kiest het adres met de referentie van de zaak, ook als er een standaardadres is', () => {
    const contactgegevens = [
      getContactgegeven({ id: '1' }),
      getContactgegeven({
        id: '2',
        waarde: 'zaak@example.nl',
        isDefault: false,
        referentie: 'ZAAK-1',
      }),
    ];

    expect(kiesEmailAdresVoorZaak(contactgegevens, 'ZAAK-1')).toEqual({
      adres: 'zaak@example.nl',
      bron: 'zaak',
    });
  });

  test('valt terug op het standaard e-mailadres als de zaak geen eigen adres heeft', () => {
    const contactgegevens = [getContactgegeven()];

    expect(kiesEmailAdresVoorZaak(contactgegevens, 'ZAAK-1')).toEqual({
      adres: 'standaard@example.nl',
      bron: 'standaard',
    });
  });

  test('negeert het adres van een andere zaak', () => {
    const contactgegevens = [
      getContactgegeven({ id: '1' }),
      getContactgegeven({
        id: '2',
        waarde: 'andere-zaak@example.nl',
        isDefault: false,
        referentie: 'ZAAK-2',
      }),
    ];

    expect(kiesEmailAdresVoorZaak(contactgegevens, 'ZAAK-1')).toEqual({
      adres: 'standaard@example.nl',
      bron: 'standaard',
    });
  });

  test('negeert telefoonnummers', () => {
    const contactgegevens = [
      getContactgegeven({
        id: '1',
        type: 'Telefoonnummer',
        waarde: '0612345678',
        referentie: 'ZAAK-1',
      }),
    ];

    expect(kiesEmailAdresVoorZaak(contactgegevens, 'ZAAK-1')).toBeNull();
  });

  test('geeft null zonder zaakadres en zonder standaardadres', () => {
    const contactgegevens = [
      getContactgegeven({ waarde: 'ander@example.nl', isDefault: false }),
    ];

    expect(kiesEmailAdresVoorZaak(contactgegevens, 'ZAAK-1')).toBeNull();
  });
});

describe('checkDemoMailInvoer', () => {
  test('geeft geen problemen bij een geldig BSN en een zaak', () => {
    expect(checkDemoMailInvoer({ bsn: '999990019', zaak: 'ZAAK-1' })).toEqual(
      []
    );
  });

  test('meldt een ontbrekend BSN en een ontbrekende zaak', () => {
    expect(checkDemoMailInvoer({})).toEqual([
      '--bsn ontbreekt',
      '--zaak ontbreekt',
    ]);
  });

  test('meldt een BSN zonder 9 cijfers', () => {
    expect(checkDemoMailInvoer({ bsn: '12345', zaak: 'ZAAK-1' })).toEqual([
      'Een BSN heeft 9 cijfers',
    ]);
  });

  test('weigert het BSN van de OMC-producttests', () => {
    expect(
      checkDemoMailInvoer({ bsn: OMC_PRODUCTTEST_BSN, zaak: 'ZAAK-1' })
    ).toEqual([expect.stringContaining(OMC_PRODUCTTEST_BSN)]);
  });
});
