// Hulpfuncties voor het demoscript dat via NotifyNL een mail verstuurt naar het adres dat de burger heeft gekozen.
import { OMC_PRODUCTTEST_BSN } from './zgw-script-helpers.ts';
import type { ContactgegevenSource } from '../server/services/klantcontact/klantcontact-profieldienst-types.ts';

export type GekozenEmailAdres = {
  adres: string;
  bron: 'zaak' | 'standaard';
};

// Dezelfde volgorde als de OMC: eerst het e-mailadres van de zaak (referentie = zaakidentificatie),
// daarna het standaardadres. Telefoonnummers tellen niet mee, want de demo verstuurt alleen e-mail.
export function kiesEmailAdresVoorZaak(
  contactgegevens: ContactgegevenSource[],
  zaakIdentificatie: string
): GekozenEmailAdres | null {
  const emailAdressen = contactgegevens.filter(({ type }) => type === 'Email');

  const zaakAdres = emailAdressen.find(
    ({ referentie }) => referentie === zaakIdentificatie
  );

  if (zaakAdres) {
    return { adres: zaakAdres.waarde, bron: 'zaak' };
  }

  const standaardAdres = emailAdressen.find(({ isDefault }) => isDefault);

  return standaardAdres
    ? { adres: standaardAdres.waarde, bron: 'standaard' }
    : null;
}

export function checkDemoMailInvoer({
  bsn,
  zaak,
}: {
  bsn?: string;
  zaak?: string;
}): string[] {
  return [
    !bsn && '--bsn ontbreekt',
    bsn && !/^\d{9}$/.test(bsn) && 'Een BSN heeft 9 cijfers',
    bsn === OMC_PRODUCTTEST_BSN &&
      `${OMC_PRODUCTTEST_BSN} gebruiken de producttests van de OMC. Kies een ander BSN.`,
    !zaak && '--zaak ontbreekt',
  ].filter((probleem): probleem is string => !!probleem);
}
