import { useMemo } from 'react';

import {
  getOpenZaakThemaId,
  OPENZAAK_ZAKEN_THEMA_ID,
} from '../../../../../../../server/services/klantcontact/klantcontact-thema-voorkeur.ts';
import { useAppStateStore } from '../../../../../../hooks/useAppStateStore.ts';
import { themaConfig as klantContactThemaConfig } from '../KlantContact-thema-config.ts';

export type ZaakVoorkeurZaak = {
  // Dezelfde waarde als de `zaakIdentificatie` die de BFF als `referentie` opslaat (WP3 en WP5).
  zaakIdentificatie: string;
  omschrijving: string;
};

export type ZaakVoorkeurThema = {
  id: string;
  title: string;
  route: string;
  zaken: ZaakVoorkeurZaak[];
};

export { OPENZAAK_ZAKEN_THEMA_ID };
const OPENZAAK_ZAKEN_THEMA_TITLE = 'Zaken';

// Versies van een OpenZaak-zaaktype hebben dezelfde identificatie en vallen onder één thema.
export function useZaakVoorkeurThemas(): ZaakVoorkeurThema[] {
  const klantContact = useAppStateStore((state) => state.KLANT_CONTACT);

  return useMemo(() => {
    const openZaakZaken =
      klantContact.content?.communicatievoorkeuren?.zaken ?? [];
    const themas = new Map<string, ZaakVoorkeurThema>();

    openZaakZaken.forEach(({ zaakIdentificatie, omschrijving, zaaktype }) => {
      const id = zaaktype
        ? getOpenZaakThemaId(zaaktype.identificatie)
        : OPENZAAK_ZAKEN_THEMA_ID;
      const thema = themas.get(id) ?? {
        id,
        title: zaaktype?.omschrijving ?? OPENZAAK_ZAKEN_THEMA_TITLE,
        // Er is (nog) geen themapagina voor deze zaken, dus de link gaat naar Mijn contact.
        route: klantContactThemaConfig.route.path,
        zaken: [],
      };

      thema.zaken.push({ zaakIdentificatie, omschrijving });
      themas.set(id, thema);
    });

    // Op alfabet, met de zaken zonder bekend zaaktype als laatste.
    return [...themas.values()].sort(
      (a, b) =>
        Number(a.id === OPENZAAK_ZAKEN_THEMA_ID) -
          Number(b.id === OPENZAAK_ZAKEN_THEMA_ID) ||
        a.title.localeCompare(b.title, 'nl')
    );
  }, [klantContact]);
}
