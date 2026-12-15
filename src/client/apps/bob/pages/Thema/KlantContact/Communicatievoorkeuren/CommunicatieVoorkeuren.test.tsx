import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CommunicatieVoorkeuren } from './CommunicatieVoorkeuren.tsx';
import {
  OPENZAAK_ZAKEN_THEMA_ID,
  type ZaakVoorkeurThema,
} from './useZaakVoorkeurThemas.ts';
import type {
  ContactgegevenFrontend,
  ContactgegevenPerTypeFrontend,
  ThemaKanaalVoorkeurFrontend,
  ZaakKanaalVoorkeurFrontend,
} from '../../../../../../../server/services/klantcontact/klantcontact-profieldienst-types.ts';
import type { KlantcontactResponseData } from '../../../../../../../server/services/klantcontact/klantcontact.types.ts';
import { bffApi } from '../../../../../../../testing/utils.ts';
import type { ApiResponse } from '../../../../../../../universal/helpers/api.ts';
import { useAppStateStore } from '../../../../../../hooks/useAppStateStore.ts';
import { themaConfig } from '../KlantContact-thema-config.ts';

const ZAAK_1 = 'ZAAK-2026-0000000166';
const ZAAK_2 = 'ZAAK-2026-0000000171';

function createContactgegeven(
  contactgegeven: Pick<ContactgegevenFrontend, 'type' | 'value'> &
    Partial<ContactgegevenFrontend>
): ContactgegevenFrontend {
  return {
    id: `${contactgegeven.type.toLowerCase()}-1`,
    isVerified: true,
    dateModified: '2026-06-01T10:00:00.000Z',
    dateModifiedFormatted: '1 juni 2026',
    ...contactgegeven,
  };
}

function getStandaardContactgegevens(
  overrides: Partial<ContactgegevenPerTypeFrontend> = {}
): ContactgegevenPerTypeFrontend {
  return {
    Email: createContactgegeven({
      id: 'email-1',
      type: 'Email',
      value: 'test@example.com',
    }),
    Telefoonnummer: createContactgegeven({
      id: 'telefoon-1',
      type: 'Telefoonnummer',
      value: '0612345678',
    }),
    ApplicatieId: createContactgegeven({
      id: 'app-1',
      type: 'ApplicatieId',
      value: '8593619876',
    }),
    Postadres: createContactgegeven({ type: 'Postadres', value: null }),
    Berichtenbox: createContactgegeven({
      id: null,
      type: 'Berichtenbox',
      value: null,
      disabled: true,
    }),
    ...overrides,
  };
}

const zaakThemas: ZaakVoorkeurThema[] = [
  {
    id: OPENZAAK_ZAKEN_THEMA_ID,
    title: 'Zaken',
    route: themaConfig.route.path,
    zaken: [
      { zaakIdentificatie: ZAAK_1, omschrijving: 'Melding openbare ruimte' },
      { zaakIdentificatie: ZAAK_2, omschrijving: 'Aanvraag parkeervergunning' },
    ],
  },
];

// Zoals de BFF het teruggeeft (ZaakKanaalVoorkeurFrontend): het zaakadres is een eigen record met een eigen id.
function createVoorkeur(
  zaakIdentificatie: string,
  contactgegeven: Pick<ContactgegevenFrontend, 'type' | 'value'> &
    Partial<ContactgegevenFrontend>
): ZaakKanaalVoorkeurFrontend {
  return {
    zaakIdentificatie,
    contactgegeven: createContactgegeven({
      id: 'zaakadres-1',
      ...contactgegeven,
    }),
  };
}

const smsVoorkeur = createVoorkeur(ZAAK_1, {
  type: 'Telefoonnummer',
  value: '0612345678',
});

const themaSmsVoorkeur: ThemaKanaalVoorkeurFrontend = {
  themaId: OPENZAAK_ZAKEN_THEMA_ID,
  contactgegeven: createContactgegeven({
    id: 'themaadres-1',
    type: 'Telefoonnummer',
    value: '0612345678',
  }),
};

const themaEmailVoorkeur: ThemaKanaalVoorkeurFrontend = {
  themaId: OPENZAAK_ZAKEN_THEMA_ID,
  contactgegeven: createContactgegeven({
    id: 'themaadres-email',
    type: 'Email',
    value: 'test@example.com',
  }),
};

function setStateInStore(
  zaakKanaalVoorkeuren: ZaakKanaalVoorkeurFrontend[],
  themaKanaalVoorkeuren: ThemaKanaalVoorkeurFrontend[] = []
) {
  useAppStateStore.setState({
    KLANT_CONTACT: {
      status: 'OK',
      content: {
        contactmomenten: [],
        afspraken: [],
        communicatievoorkeuren: {
          standaardContactgegevens: getStandaardContactgegevens(),
          zaakKanaalVoorkeuren,
          themaKanaalVoorkeuren,
        },
      },
    } as unknown as ApiResponse<KlantcontactResponseData>,
  });
}

function getZaakVoorkeurenInStore() {
  return useAppStateStore.getState().KLANT_CONTACT.content
    ?.communicatievoorkeuren?.zaakKanaalVoorkeuren;
}

function getThemaVoorkeurenInStore() {
  return useAppStateStore.getState().KLANT_CONTACT.content
    ?.communicatievoorkeuren?.themaKanaalVoorkeuren;
}

function setZaakvoorkeurenToggle(active: boolean) {
  if (active) {
    setThemavoorkeurenToggle(false);
  }
  (themaConfig.featureToggle.zaakvoorkeuren as { active: boolean }).active =
    active;
}

function setThemavoorkeurenToggle(active: boolean) {
  (themaConfig.featureToggle.themavoorkeuren as { active: boolean }).active =
    active;
}

type Props = Partial<Parameters<typeof CommunicatieVoorkeuren>[0]>;

function renderCommunicatieVoorkeuren(props: Props = {}) {
  return render(
    <MemoryRouter>
      <CommunicatieVoorkeuren
        standaardContactgegevens={getStandaardContactgegevens()}
        aangeslotenDiensten={[]}
        zaakKanaalVoorkeuren={[]}
        zaakThemas={[]}
        {...props}
      />
    </MemoryRouter>
  );
}

function getContactgegevens() {
  return screen
    .getByRole('heading', { level: 2, name: 'Mijn contactgegevens' })
    .closest('section') as HTMLElement;
}

// Het blok van één contactgegeven: de kop, de uitleg en de waarde met de acties.
function getBlock(heading: string) {
  return screen
    .getByRole('heading', { level: 3, name: heading })
    .closest('div') as HTMLElement;
}

function getTable() {
  return screen.getByRole('table', {
    name: 'Mijn communicatievoorkeuren per thema',
  });
}

function getZakenRow() {
  return within(getTable()).getByRole('row', { name: /Zaken/ });
}

describe('CommunicatieVoorkeuren', () => {
  const originalZaakvoorkeurenToggle =
    themaConfig.featureToggle.zaakvoorkeuren.active;
  const originalThemavoorkeurenToggle =
    themaConfig.featureToggle.themavoorkeuren.active;

  beforeEach(() => {
    vi.clearAllMocks();
    setStateInStore([]);
  });

  afterEach(() => {
    setZaakvoorkeurenToggle(originalZaakvoorkeurenToggle);
    setThemavoorkeurenToggle(originalThemavoorkeurenToggle);
  });

  describe('Mijn contactgegevens', () => {
    it('toont de blokken uit het wireframe, met uitleg en zonder postadres', () => {
      renderCommunicatieVoorkeuren();

      expect(
        screen.getByRole('heading', { level: 2, name: 'Mijn contactgegevens' })
      ).toBeInTheDocument();

      expect(
        screen
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent)
      ).toEqual([
        'E-mailadres',
        'Mobiele telefoonnummer',
        'Amsterdam App',
        'Berichtenbox',
      ]);
      expect(
        screen.getByText(
          'Voor sommige diensten is het belangrijk dat het telefoonnummer actief beheerd wordt.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText('Postadres')).not.toBeInTheDocument();
    });

    it('toont geen laatst gevalideerd op zonder datum, maar wel het gevalideerde adres', () => {
      renderCommunicatieVoorkeuren({
        standaardContactgegevens: getStandaardContactgegevens({
          Email: createContactgegeven({
            id: 'email-1',
            type: 'Email',
            value: 'test@example.com',
            dateModified: null,
            dateModifiedFormatted: null,
          }),
        }),
      });

      expect(getBlock('E-mailadres')).toHaveTextContent('test@example.com');
      expect(getBlock('E-mailadres')).not.toHaveTextContent(
        'laatst gevalideerd'
      );
    });

    it('toont bij een gevalideerd e-mailadres valideer opnieuw, wijzig en verwijder', () => {
      renderCommunicatieVoorkeuren();

      expect(getBlock('E-mailadres')).toHaveTextContent(
        'test@example.com (laatst gevalideerd op 1 juni 2026)'
      );
      expect(getBlock('Mobiele telefoonnummer')).toHaveTextContent(
        'standaard: 0612345678 (laatst gevalideerd op 1 juni 2026)'
      );

      const hrefs = within(getContactgegevens())
        .getAllByRole('link', { name: 'valideer opnieuw' })
        .map((link) => link.getAttribute('href'));
      expect(hrefs).toEqual([
        '/mijn-contact/contactgegeven-instellen/Email/1/valideren/email-1',
        '/mijn-contact/contactgegeven-instellen/Telefoonnummer/1/valideren',
      ]);
      expect(
        within(getContactgegevens())
          .getAllByRole('link', { name: 'wijzig' })
          .map((link) => link.getAttribute('href'))
      ).toEqual([
        '/mijn-contact/contactgegeven-instellen/Email/1/wijzigen/email-1',
        '/mijn-contact/contactgegeven-instellen/Telefoonnummer/1/wijzigen',
      ]);
      expect(screen.getByRole('button', { name: 'verwijder' })).toBeVisible();
    });

    it('toont bij een ongevalideerd e-mailadres valideer in plaats van valideer opnieuw', () => {
      renderCommunicatieVoorkeuren({
        standaardContactgegevens: getStandaardContactgegevens({
          Email: createContactgegeven({
            type: 'Email',
            value: 'test@example.com',
            isVerified: false,
          }),
        }),
      });

      expect(
        screen.getByText(/Dit e-mailadres is nog niet gevalideerd/)
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'valideer' })).toHaveAttribute(
        'href',
        '/mijn-contact/contactgegeven-instellen/Email/1/valideren/email-1'
      );
    });

    it('vraagt om een telefoonnummer en e-mailadres als ze nog niet bekend zijn', () => {
      renderCommunicatieVoorkeuren({
        standaardContactgegevens: getStandaardContactgegevens({
          Email: createContactgegeven({ id: null, type: 'Email', value: null }),
          Telefoonnummer: createContactgegeven({
            id: null,
            type: 'Telefoonnummer',
            value: null,
          }),
        }),
      });

      expect(
        screen.getByRole('link', { name: 'Geef uw e-mailadres aan ons door' })
      ).toHaveAttribute(
        'href',
        '/mijn-contact/contactgegeven-instellen/Email/1/instellen'
      );
      expect(
        screen.getByRole('link', {
          name: 'Geef uw mobiele telefoonnummer aan ons door',
        })
      ).toHaveAttribute(
        'href',
        '/mijn-contact/contactgegeven-instellen/Telefoonnummer/1/instellen'
      );
    });

    it('toont de Amsterdam App met ontkoppel, en de berichtenbox als nog niet gekoppeld zonder actie', () => {
      renderCommunicatieVoorkeuren();

      expect(getBlock('Amsterdam App')).toHaveTextContent(
        'Amsterdam App ID: 8593619876 (gedownload op 1 juni 2026)'
      );
      expect(screen.getByRole('button', { name: 'ontkoppel' })).toBeVisible();

      const berichtenbox = getBlock('Berichtenbox');
      expect(
        within(berichtenbox).getByText('Nog niet gekoppeld')
      ).toBeVisible();
      expect(within(berichtenbox).queryByRole('link')).not.toBeInTheDocument();
      expect(
        within(berichtenbox).queryByRole('button')
      ).not.toBeInTheDocument();
    });

    it('verstuurt een delete-aanroep als de gebruiker het verwijderen bevestigt', async () => {
      const user = userEvent.setup();
      const deleteScope = bffApi
        .post('/services/klantcontact/contactgegeven/delete', /id=email-1/)
        .reply(200, { status: 'OK', content: null });

      renderCommunicatieVoorkeuren();

      await user.click(screen.getByRole('button', { name: 'verwijder' }));
      expect(
        screen.getByRole('heading', { name: 'E-mailadres verwijderen' })
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Ja, verwijderen' }));

      await waitFor(() => {
        expect(deleteScope.isDone()).toBe(true);
      });
    });

    it('toont een foutmelding als het verwijderen mislukt', async () => {
      const user = userEvent.setup();
      const deleteScope = bffApi
        .post('/services/klantcontact/contactgegeven/delete', /id=email-1/)
        .reply(500, {
          status: 'ERROR',
          message: 'Delete failed',
          content: null,
        });

      renderCommunicatieVoorkeuren();

      await user.click(screen.getByRole('button', { name: 'verwijder' }));
      await user.click(screen.getByRole('button', { name: 'Ja, verwijderen' }));

      await waitFor(() => {
        expect(deleteScope.isDone()).toBe(true);
        expect(screen.getByText('Verwijderen mislukt')).toBeInTheDocument();
      });
      expect(
        screen.getByText(
          'Er is iets misgegaan bij het verwijderen van dit e-mailadres. Probeer het later opnieuw.'
        )
      ).toBeInTheDocument();
    });

    it('ontkoppelt de Amsterdam App na bevestiging', async () => {
      const user = userEvent.setup();
      const deleteScope = bffApi
        .post('/services/klantcontact/contactgegeven/delete', /id=app-1/)
        .reply(200, { status: 'OK', content: null });

      renderCommunicatieVoorkeuren();

      await user.click(screen.getByRole('button', { name: 'ontkoppel' }));
      expect(
        screen.getByRole('heading', { name: 'Amsterdam App ontkoppelen' })
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Ja, verwijderen' }));

      await waitFor(() => {
        expect(deleteScope.isDone()).toBe(true);
      });
    });
  });

  describe('Mijn communicatievoorkeuren', () => {
    it('toont de kolommen uit het wireframe', () => {
      renderCommunicatieVoorkeuren();

      expect(
        screen.getByRole('heading', {
          level: 2,
          name: 'Mijn communicatievoorkeuren',
        })
      ).toBeInTheDocument();

      const headers = within(getTable()).getAllByRole('columnheader');
      expect(headers.map((header) => header.textContent)).toEqual([
        expect.stringMatching(/^Thema/),
        expect.stringMatching(/^Bericht locaties/),
        expect.stringMatching(/^Notificaties ontvangen op/),
      ]);
      expect(screen.getByRole('link', { name: '14 020' })).toHaveAttribute(
        'href',
        'tel:14020'
      );
    });

    it('toont de rij Standaard instelling met de standaardkanalen en een link naar Mijn contactgegevens', () => {
      renderCommunicatieVoorkeuren();

      const row = within(getTable()).getByRole('row', {
        name: /Standaard instelling/,
      });
      expect(within(row).getByText('Mijn Amsterdam')).toBeInTheDocument();
      expect(row).toHaveTextContent(
        'test@example.com, sms: 0612345678, de AmsterdamApp'
      );
      expect(within(row).getByRole('link', { name: 'wijzig' })).toHaveAttribute(
        'href',
        '#mijn-contactgegevens'
      );
      expect(document.getElementById('mijn-contactgegevens')).toContainElement(
        screen.getByRole('heading', { name: 'Mijn contactgegevens' })
      );
    });

    it('toont aangesloten diensten met de standaardinstelling en zonder wijzig', () => {
      renderCommunicatieVoorkeuren({
        aangeslotenDiensten: [
          { id: 'parkeren', beschrijving: 'Parkeren' },
          { id: 'afval', beschrijving: 'Afval' },
        ],
      });

      const row = within(getTable()).getByRole('row', { name: /Parkeren/ });
      expect(within(row).getAllByText('standaard')).toHaveLength(2);
      expect(within(row).queryByRole('button')).not.toBeInTheDocument();
      expect(within(getTable()).getByText('Afval')).toBeInTheDocument();
    });

    it('toont een dienst niet dubbel als er al een thema met zaken met die naam is', () => {
      renderCommunicatieVoorkeuren({
        aangeslotenDiensten: [{ id: 'zaken', beschrijving: 'Zaken' }],
        zaakThemas,
      });

      expect(
        within(getTable()).getAllByRole('row', { name: /Zaken/ })
      ).toHaveLength(1);
    });

    it('toont een thema met zaken als link naar het thema, met standaard zolang er geen voorkeur is', () => {
      renderCommunicatieVoorkeuren({ zaakThemas });

      const row = getZakenRow();
      expect(within(row).getByRole('link', { name: 'Zaken' })).toHaveAttribute(
        'href',
        themaConfig.route.path
      );
      expect(within(row).getAllByText('standaard')).toHaveLength(2);
    });

    it('toont het gekozen kanaal naast standaard als een deel van de zaken een voorkeur heeft', () => {
      setZaakvoorkeurenToggle(true);
      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [smsVoorkeur],
      });

      expect(getZakenRow()).toHaveTextContent('standaard, sms: 0612345678');
    });

    it('toont geen standaard als elke zaak een voorkeur heeft', () => {
      setZaakvoorkeurenToggle(true);
      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [
          smsVoorkeur,
          createVoorkeur(ZAAK_2, {
            type: 'Telefoonnummer',
            value: '0612345678',
          }),
        ],
      });

      const cellen = within(getZakenRow()).getAllByRole('cell');
      expect(cellen[2]).toHaveTextContent(/^sms: 0612345678/);
    });
  });

  describe('keuze per zaak', () => {
    async function openModal(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        within(getZakenRow()).getByRole('button', { name: 'wijzig' })
      );
      expect(
        screen.getByRole('heading', { name: 'Notificaties voor Zaken' })
      ).toBeInTheDocument();
    }

    function getZaakForm(zaakIdentificatie: string) {
      const group = screen.getByRole('group', {
        name: new RegExp(zaakIdentificatie),
      });
      return {
        group,
        form: group.closest('form') as HTMLFormElement,
      };
    }

    beforeEach(() => {
      setZaakvoorkeurenToggle(true);
    });

    it('toont geen wijzig bij een thema als de toggle zaakvoorkeuren uit staat', () => {
      setZaakvoorkeurenToggle(false);
      renderCommunicatieVoorkeuren({ zaakThemas });

      expect(
        within(getZakenRow()).queryByRole('button', { name: 'wijzig' })
      ).not.toBeInTheDocument();
    });

    it('toont per zaak de keuze uit standaard en de gevalideerde kanalen', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({ zaakThemas });
      await openModal(user);

      const { group } = getZaakForm(ZAAK_1);
      expect(
        within(group)
          .getAllByRole('radio')
          .map((radio) => radio.getAttribute('value'))
      ).toEqual([
        'standaard',
        'Email:test@example.com',
        'Telefoonnummer:0612345678',
      ]);
      expect(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      ).toBeInTheDocument();
      expect(
        within(group).getByRole('radio', { name: 'SMS: 0612345678' })
      ).toBeInTheDocument();
      expect(getZaakForm(ZAAK_2).group).toBeInTheDocument();
    });

    it('biedt een ongevalideerd kanaal niet aan als keuze', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        zaakThemas,
        standaardContactgegevens: getStandaardContactgegevens({
          Telefoonnummer: createContactgegeven({
            type: 'Telefoonnummer',
            value: '0612345678',
            isVerified: false,
          }),
        }),
      });
      await openModal(user);

      expect(
        screen.queryByRole('radio', { name: 'SMS: 0612345678' })
      ).not.toBeInTheDocument();
    });

    it('wijst naar Mijn contactgegevens als er geen gevalideerd kanaal is', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        zaakThemas,
        standaardContactgegevens: getStandaardContactgegevens({
          Email: createContactgegeven({ type: 'Email', value: null }),
          Telefoonnummer: createContactgegeven({
            type: 'Telefoonnummer',
            value: null,
          }),
        }),
      });
      await openModal(user);

      expect(
        screen.getAllByText(
          /U heeft nog geen gevalideerd e-mailadres of mobiel telefoonnummer/
        )
      ).toHaveLength(2); // één per zaak: de BFF kent voor dit thema geen themakeuze
    });

    it('selecteert de bestaande voorkeur op kanaal en waarde, ook al heeft het zaakadres een ander id', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [smsVoorkeur],
      });
      await openModal(user);

      const { group, form } = getZaakForm(ZAAK_1);
      expect(
        within(group).getByRole('radio', { name: 'SMS: 0612345678' })
      ).toBeChecked();
      expect(
        within(form).getByRole('button', { name: 'Opslaan' })
      ).toBeDisabled();
      expect(
        within(form).getByText(/Huidige keuze: SMS: 0612345678/)
      ).toBeVisible();

      // De andere zaak heeft geen voorkeur en volgt de standaardinstelling.
      expect(
        within(getZaakForm(ZAAK_2).group).getByRole('radio', {
          name: 'Standaardinstelling gebruiken',
        })
      ).toBeChecked();
    });

    it('zet de voorkeur met de payload die de BFF verwacht en bewaart het antwoord van de BFF', async () => {
      const user = userEvent.setup();
      const voorkeur = createVoorkeur(ZAAK_1, {
        id: 'nieuw-zaakadres',
        type: 'Telefoonnummer',
        value: '0612345678',
        isVerified: false,
      });
      const setScope = bffApi
        .post('/services/klantcontact/zaakvoorkeur/set', {
          zaakIdentificatie: ZAAK_1,
          kanaal: 'Telefoonnummer',
          value: '0612345678',
        })
        .reply(200, { status: 'OK', content: voorkeur });

      renderCommunicatieVoorkeuren({ zaakThemas });
      await openModal(user);

      const { group, form } = getZaakForm(ZAAK_1);
      const opslaan = within(form).getByRole('button', { name: 'Opslaan' });
      expect(opslaan).toBeDisabled();

      await user.click(
        within(group).getByRole('radio', { name: 'SMS: 0612345678' })
      );
      await user.click(opslaan);

      await waitFor(() => {
        expect(setScope.isDone()).toBe(true);
        expect(screen.getByText('Voorkeur opgeslagen')).toBeInTheDocument();
      });
      expect(getZaakVoorkeurenInStore()).toEqual([voorkeur]);
    });

    it('verwijdert de voorkeur van de zaak als de gebruiker terugkeert naar standaard', async () => {
      const user = userEvent.setup();
      const andereVoorkeur = createVoorkeur(ZAAK_2, {
        type: 'Email',
        value: 'test@example.com',
      });
      setStateInStore([smsVoorkeur, andereVoorkeur]);
      const deleteScope = bffApi
        .post('/services/klantcontact/zaakvoorkeur/delete', {
          zaakIdentificatie: ZAAK_1,
        })
        .reply(200, { status: 'OK', content: null });

      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [smsVoorkeur, andereVoorkeur],
      });
      await openModal(user);

      const { group, form } = getZaakForm(ZAAK_1);
      await user.click(
        within(group).getByRole('radio', {
          name: 'Standaardinstelling gebruiken',
        })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(deleteScope.isDone()).toBe(true);
        expect(screen.getByText('Voorkeur opgeslagen')).toBeInTheDocument();
      });
      expect(getZaakVoorkeurenInStore()).toEqual([andereVoorkeur]);
    });

    it('toont een foutmelding en behoudt de voorkeur als de BFF weigert (zoals zolang de zaakcontrole van WP8 ontbreekt)', async () => {
      const user = userEvent.setup();
      setStateInStore([smsVoorkeur]);
      const setScope = bffApi
        .post('/services/klantcontact/zaakvoorkeur/set')
        .reply(503, {
          status: 'ERROR',
          message: 'Controleren van de zaak mislukt',
          content: null,
        });

      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [smsVoorkeur],
      });
      await openModal(user);

      const { group, form } = getZaakForm(ZAAK_1);
      await user.click(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(setScope.isDone()).toBe(true);
        expect(screen.getByText('Opslaan mislukt')).toBeInTheDocument();
      });
      expect(screen.queryByText('Voorkeur opgeslagen')).not.toBeInTheDocument();
      expect(getZaakVoorkeurenInStore()).toEqual([smsVoorkeur]);
    });

    it('toont de foutmelding van de BFF als het e-mailadres ongeldig is, in plaats van later opnieuw proberen', async () => {
      const user = userEvent.setup();
      setStateInStore([smsVoorkeur]);
      const setScope = bffApi
        .post('/services/klantcontact/zaakvoorkeur/set')
        .reply(400, {
          status: 'ERROR',
          message: 'Voer een geldig e-mailadres in',
          content: null,
        });

      renderCommunicatieVoorkeuren({
        zaakThemas,
        zaakKanaalVoorkeuren: [smsVoorkeur],
      });
      await openModal(user);

      const { group, form } = getZaakForm(ZAAK_1);
      await user.click(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(setScope.isDone()).toBe(true);
        expect(
          within(form).getByText('Voer een geldig e-mailadres in')
        ).toBeInTheDocument();
      });
      expect(
        within(form).queryByText(/Probeer het later opnieuw/)
      ).not.toBeInTheDocument();
      expect(getZaakVoorkeurenInStore()).toEqual([smsVoorkeur]);
    });
  });

  describe('keuze voor het hele thema', () => {
    const themaProps = {
      zaakThemas,
      themaKeuzeThemaIds: [OPENZAAK_ZAKEN_THEMA_ID],
    };

    async function openModal(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        within(getZakenRow()).getByRole('button', { name: 'wijzig' })
      );
    }

    function getThemaForm() {
      const group = screen.getByRole('group', {
        name: 'Alle zaken van Zaken',
      });
      return { group, form: group.closest('form') as HTMLFormElement };
    }

    beforeEach(() => {
      setZaakvoorkeurenToggle(false);
      setThemavoorkeurenToggle(true);
    });

    it('selecteert het eerder gekozen e-mailadres voor het thema', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [themaEmailVoorkeur],
      });
      await openModal(user);

      const { group, form } = getThemaForm();
      expect(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      ).toBeChecked();
      expect(
        within(form).getByRole('button', { name: 'Opslaan' })
      ).toBeDisabled();
    });

    it('toont in de tabel de e-mailkeuze voor alle zaken van het thema', () => {
      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [themaEmailVoorkeur],
      });

      const cellen = within(getZakenRow()).getAllByRole('cell');
      expect(cellen[2]).toHaveTextContent(/^e-mail: test@example.com/);
      expect(cellen[2]).not.toHaveTextContent('standaard');
    });

    it('biedt een geverifieerd mobiel nummer naast e-mail en de standaardinstelling aan', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren(themaProps);
      await openModal(user);

      const { group } = getThemaForm();
      expect(
        within(group)
          .getAllByRole('radio')
          .map((radio) => radio.getAttribute('value'))
      ).toEqual([
        'standaard',
        'Email:test@example.com',
        'Telefoonnummer:0612345678',
      ]);
    });

    it.each([
      {
        naam: 'ongeverifieerd mobiel nummer',
        value: '0612345678',
        isVerified: false,
      },
      {
        naam: 'geverifieerd vast nummer',
        value: '0201234567',
        isVerified: true,
      },
    ])('biedt geen sms-optie voor een $naam', async ({ value, isVerified }) => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        ...themaProps,
        standaardContactgegevens: getStandaardContactgegevens({
          Telefoonnummer: createContactgegeven({
            type: 'Telefoonnummer',
            value,
            isVerified,
          }),
        }),
      });
      await openModal(user);

      const { group } = getThemaForm();
      expect(
        within(group).queryByRole('radio', { name: /SMS/ })
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/Valideer dan eerst uw mobiele telefoonnummer/)
      ).toBeVisible();
      expect(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      ).toBeVisible();
    });

    it('selecteert de opgeslagen sms-keuze bij een lokaal geschreven mobiel nummer', async () => {
      const user = userEvent.setup();
      const opgeslagenSms = {
        ...themaSmsVoorkeur,
        contactgegeven: {
          ...themaSmsVoorkeur.contactgegeven,
          value: '+31612345678',
        },
      };
      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [opgeslagenSms],
      });
      await openModal(user);

      const { group, form } = getThemaForm();
      expect(
        within(group).getByRole('radio', { name: 'SMS: 0612345678' })
      ).toBeChecked();
      expect(
        within(form).getByRole('button', { name: 'Opslaan' })
      ).toBeDisabled();
      expect(within(getZakenRow()).getAllByRole('cell')[2]).toHaveTextContent(
        'sms: +31612345678'
      );
    });

    it('vervangt e-mail door sms voor het hele thema en bewaart de voorkeur voor een ander thema', async () => {
      const user = userEvent.setup();
      const afvalThema = {
        id: 'OPENZAAK_ZAKEN_AFVAL',
        title: 'Afval',
        route: themaConfig.route.path,
        zaken: [{ zaakIdentificatie: 'ZAAK-3', omschrijving: 'Afvalmelding' }],
      };
      const afvalVoorkeur = { ...themaEmailVoorkeur, themaId: afvalThema.id };
      const oudeZaakvoorkeur = createVoorkeur(ZAAK_1, {
        type: 'Email',
        value: 'test@example.com',
      });
      setStateInStore([oudeZaakvoorkeur], [themaEmailVoorkeur, afvalVoorkeur]);
      const setThema = bffApi
        .post('/services/klantcontact/themavoorkeur/set', {
          themaId: OPENZAAK_ZAKEN_THEMA_ID,
          kanaal: 'Telefoonnummer',
          value: '0612345678',
        })
        .reply(200, { status: 'OK', content: themaSmsVoorkeur });

      renderCommunicatieVoorkeuren({
        ...themaProps,
        zaakThemas: [...zaakThemas, afvalThema],
        themaKeuzeThemaIds: [...themaProps.themaKeuzeThemaIds, afvalThema.id],
        themaKanaalVoorkeuren: [themaEmailVoorkeur, afvalVoorkeur],
        zaakKanaalVoorkeuren: [oudeZaakvoorkeur],
      });
      await openModal(user);

      const { group, form } = getThemaForm();
      expect(
        screen.queryByRole('group', { name: new RegExp(ZAAK_1) })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('group', { name: new RegExp(ZAAK_2) })
      ).not.toBeInTheDocument();
      await user.click(
        within(group).getByRole('radio', { name: 'SMS: 0612345678' })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(setThema.isDone()).toBe(true);
        expect(screen.getByText('Voorkeur opgeslagen')).toBeInTheDocument();
      });
      expect(getThemaVoorkeurenInStore()).toEqual([
        afvalVoorkeur,
        themaSmsVoorkeur,
      ]);
      expect(getZaakVoorkeurenInStore()).toEqual([oudeZaakvoorkeur]);
    });

    it('laat bij een onderbroken wissel beide keuzes opnieuw toe zonder een voorkeur te suggereren', async () => {
      const user = userEvent.setup();
      const beide = [themaEmailVoorkeur, themaSmsVoorkeur];
      setStateInStore([], beide);
      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: beide,
      });
      expect(getZakenRow()).toHaveTextContent('Kies uw voorkeur opnieuw');
      await openModal(user);
      const { group, form } = getThemaForm();
      expect(within(group).queryByRole('radio', { checked: true })).toBeNull();
      const opslaan = within(form).getByRole('button', { name: 'Opslaan' });
      expect(opslaan).toBeDisabled();
      await user.click(within(group).getByRole('radio', { name: /SMS:/ }));
      expect(opslaan).toBeEnabled();
      await user.click(within(group).getByRole('radio', { name: /E-mail:/ }));
      expect(opslaan).toBeEnabled();
    });

    it('vervangt sms door het gekozen gevalideerde e-mailadres voor alle WOZ-zaken', async () => {
      const user = userEvent.setup();
      const woz = {
        ...zaakThemas[0],
        id: 'OPENZAAK_ZAKEN_MA-TEST-BEZWAAR-WOZ',
        title: 'Bezwaar WOZ-beschikking',
      };
      const oud = { ...themaSmsVoorkeur, themaId: woz.id };
      const gekozen = createContactgegeven({
        id: 'email-2',
        type: 'Email',
        value: 'woz+test@example.org',
      });
      const nieuw = {
        themaId: woz.id,
        contactgegeven: { ...gekozen, id: 'woz-email' },
      };
      setStateInStore([], [oud]);
      const wijziging = bffApi
        .post('/services/klantcontact/themavoorkeur/set', {
          themaId: woz.id,
          kanaal: 'Email',
          value: gekozen.value,
        })
        .reply(200, { status: 'OK', content: nieuw });
      renderCommunicatieVoorkeuren({
        emailadressen: [themaEmailVoorkeur.contactgegeven, gekozen],
        zaakThemas: [woz],
        themaKeuzeThemaIds: [woz.id],
        themaKanaalVoorkeuren: [oud],
      });
      const row = screen.getByRole('row', { name: /Bezwaar WOZ/ });
      await user.click(within(row).getByRole('button', { name: 'wijzig' }));
      expect(screen.getByRole('radio', { name: /SMS:/ })).toBeChecked();
      await user.click(
        screen.getByRole('radio', { name: 'E-mail: woz+test@example.org' })
      );
      await user.click(screen.getByRole('button', { name: 'Opslaan' }));
      expect(await screen.findByText('Voorkeur opgeslagen')).toBeVisible();
      expect(wijziging.isDone()).toBe(true);
      expect(getThemaVoorkeurenInStore()).toEqual([nieuw]);
    });

    it('verstuurt een nieuw geverifieerd +31-nummer voor het hele WOZ-thema met de landcode intact', async () => {
      const user = userEvent.setup();
      const woz = {
        ...zaakThemas[0],
        id: 'OPENZAAK_ZAKEN_MA-TEST-BEZWAAR-WOZ',
        title: 'Bezwaar WOZ-beschikking',
      };
      const oud = { ...themaSmsVoorkeur, themaId: woz.id };
      const mobiel = createContactgegeven({
        type: 'Telefoonnummer',
        value: '+31687654321',
      });
      const nieuw = {
        themaId: woz.id,
        contactgegeven: { ...mobiel, id: oud.contactgegeven.id },
      };
      setStateInStore([], [oud]);
      const wijziging = bffApi
        .post('/services/klantcontact/themavoorkeur/set', {
          themaId: woz.id,
          kanaal: 'Telefoonnummer',
          value: mobiel.value,
        })
        .reply(200, { status: 'OK', content: nieuw });
      renderCommunicatieVoorkeuren({
        standaardContactgegevens: getStandaardContactgegevens({
          Telefoonnummer: mobiel,
        }),
        zaakThemas: [woz],
        themaKeuzeThemaIds: [woz.id],
        themaKanaalVoorkeuren: [oud],
      });
      const row = screen.getByRole('row', { name: /Bezwaar WOZ/ });
      await user.click(within(row).getByRole('button', { name: 'wijzig' }));
      await user.click(
        screen.getByRole('radio', { name: 'SMS: +31687654321' })
      );
      await user.click(screen.getByRole('button', { name: 'Opslaan' }));
      expect(await screen.findByText('Voorkeur opgeslagen')).toBeVisible();
      expect(wijziging.isDone()).toBe(true);
      expect(getThemaVoorkeurenInStore()).toEqual([nieuw]);
    });

    it.each([
      [400, /Controleer onder Mijn contactgegevens/],
      [409, /Uw gegevens zijn intussen gewijzigd/],
      [422, /U kunt dit contactgegeven nu niet gebruiken voor dit thema/],
      [502, /controleer welke voorkeur is opgeslagen/],
      [503, /uw thema’s nu niet ophalen/],
    ] as const)(
      'geeft een passende melding bij HTTP %i en wist die bij een andere keuze',
      async (code, tekst) => {
        const user = userEvent.setup();
        bffApi.post('/services/klantcontact/themavoorkeur/set').reply(code, {
          status: 'ERROR',
          content: null,
          message: 'Technische details',
        });
        renderCommunicatieVoorkeuren(themaProps);
        await openModal(user);
        const { group, form } = getThemaForm();
        await user.click(within(group).getByRole('radio', { name: /SMS/ }));
        await user.click(within(form).getByRole('button', { name: 'Opslaan' }));
        expect(await screen.findByText(tekst)).toBeVisible();
        expect(
          screen.queryByText(/Technische details/)
        ).not.toBeInTheDocument();
        await user.click(within(group).getByRole('radio', { name: /E-mail/ }));
        expect(screen.queryByText('Opslaan mislukt')).not.toBeInTheDocument();
      }
    );

    it('meldt het apart als alleen de sms-bevestiging mislukt', async () => {
      const user = userEvent.setup();
      bffApi.post('/services/klantcontact/themavoorkeur/set').reply(200, {
        status: 'OK',
        content: { ...themaSmsVoorkeur, smsBevestigingMislukt: true },
      });
      renderCommunicatieVoorkeuren(themaProps);
      await openModal(user);
      const { group, form } = getThemaForm();
      await user.click(within(group).getByRole('radio', { name: /SMS/ }));
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));
      expect(
        await screen.findByText(/bevestiging per sms niet versturen/)
      ).toBeVisible();
      expect(screen.getByText('Voorkeur opgeslagen')).toBeVisible();
      expect(getThemaVoorkeurenInStore()).toHaveLength(1);
    });

    it('zet de themakeuze met de payload die de BFF verwacht en bewaart het antwoord', async () => {
      const user = userEvent.setup();
      const setThema = bffApi
        .post('/services/klantcontact/themavoorkeur/set', {
          themaId: OPENZAAK_ZAKEN_THEMA_ID,
          kanaal: 'Email',
          value: 'test@example.com',
        })
        .reply(200, { status: 'OK', content: themaEmailVoorkeur });

      renderCommunicatieVoorkeuren(themaProps);
      await openModal(user);

      const { group, form } = getThemaForm();
      await user.click(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(setThema.isDone()).toBe(true);
        expect(screen.getByText('Voorkeur opgeslagen')).toBeInTheDocument();
      });
      expect(getThemaVoorkeurenInStore()).toEqual([themaEmailVoorkeur]);
    });

    it('verwijdert de themakeuze als de gebruiker terugkeert naar standaard', async () => {
      const user = userEvent.setup();
      setStateInStore([], [themaEmailVoorkeur]);
      const deleteThema = bffApi
        .post('/services/klantcontact/themavoorkeur/delete', {
          themaId: OPENZAAK_ZAKEN_THEMA_ID,
        })
        .reply(200, { status: 'OK', content: null });

      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [themaEmailVoorkeur],
      });
      await openModal(user);

      const { group, form } = getThemaForm();
      expect(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      ).toBeChecked();
      await user.click(
        within(group).getByRole('radio', {
          name: 'Standaardinstelling gebruiken',
        })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(deleteThema.isDone()).toBe(true);
        expect(screen.getByText('Voorkeur opgeslagen')).toBeInTheDocument();
      });
      expect(getThemaVoorkeurenInStore()).toEqual([]);
    });

    it('toont een foutmelding en behoudt de themakeuze als de BFF weigert', async () => {
      const user = userEvent.setup();
      setStateInStore([], [themaSmsVoorkeur]);
      const setThema = bffApi
        .post('/services/klantcontact/themavoorkeur/set')
        .reply(500, { status: 'ERROR', message: 'mislukt', content: null });

      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [themaSmsVoorkeur],
      });
      await openModal(user);

      const { group, form } = getThemaForm();
      await user.click(
        within(group).getByRole('radio', { name: 'E-mail: test@example.com' })
      );
      await user.click(within(form).getByRole('button', { name: 'Opslaan' }));

      await waitFor(() => {
        expect(setThema.isDone()).toBe(true);
        expect(screen.getByText('Opslaan mislukt')).toBeInTheDocument();
      });
      expect(getThemaVoorkeurenInStore()).toEqual([themaSmsVoorkeur]);
    });

    it('toont één formulier voor het thema zonder schakelaars per zaak', async () => {
      const user = userEvent.setup();
      renderCommunicatieVoorkeuren({
        ...themaProps,
        themaKanaalVoorkeuren: [themaEmailVoorkeur],
      });
      await openModal(user);

      expect(getThemaForm().group).toBeVisible();
      expect(
        screen.queryByRole('group', { name: new RegExp(ZAAK_1) })
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('group', { name: new RegExp(ZAAK_2) })
      ).not.toBeInTheDocument();
    });

    it('toont de themakeuze ook als een van de zaken een oude zaakvoorkeur heeft', () => {
      const anderThema = {
        id: 'OPENZAAK_ZAKEN_AFVAL',
        title: 'Afval',
        route: themaConfig.route.path,
        zaken: [{ zaakIdentificatie: 'ZAAK-3', omschrijving: 'Afvalmelding' }],
      };
      renderCommunicatieVoorkeuren({
        ...themaProps,
        zaakThemas: [...zaakThemas, anderThema],
        themaKeuzeThemaIds: [...themaProps.themaKeuzeThemaIds, anderThema.id],
        zaakKanaalVoorkeuren: [smsVoorkeur],
        themaKanaalVoorkeuren: [themaEmailVoorkeur],
      });

      const notificaties = within(getZakenRow()).getAllByRole('cell')[2];
      expect(notificaties).toHaveTextContent('e-mail: test@example.com');
      expect(notificaties).not.toHaveTextContent(/sms|standaard/);
      const afval = within(getTable()).getByRole('row', { name: /Afval/ });
      expect(within(afval).getAllByRole('cell')[2]).toHaveTextContent(
        'standaard'
      );
    });

    it('toont geen wijzigknop als de BFF geen keuze kent voor dit thema', () => {
      renderCommunicatieVoorkeuren({ zaakThemas, themaKeuzeThemaIds: [] });
      expect(
        within(getZakenRow()).queryByRole('button', { name: 'wijzig' })
      ).not.toBeInTheDocument();
    });

    it('gebruikt geen themakeuze voor een thema waarvoor de BFF die niet kent', () => {
      renderCommunicatieVoorkeuren({
        zaakThemas,
        themaKanaalVoorkeuren: [themaSmsVoorkeur],
      });

      const cellen = within(getZakenRow()).getAllByRole('cell');
      expect(cellen[2]).toHaveTextContent('standaard');
      expect(cellen[2]).not.toHaveTextContent('sms: 0612345678');
    });
  });

  describe('meerdere e-mailadressen', () => {
    const tweedeEmail = createContactgegeven({
      id: 'email-2',
      type: 'Email',
      value: 'tweede@example.com',
      dateModified: '2026-05-01T10:00:00.000Z',
    });
    const eersteEmail = getStandaardContactgegevens().Email;
    const emailadressen = [eersteEmail, tweedeEmail];

    function setEmailadressenInStore() {
      setStateInStore([]);
      const { KLANT_CONTACT } = useAppStateStore.getState();
      useAppStateStore.setState({
        KLANT_CONTACT: {
          ...KLANT_CONTACT,
          content: {
            ...KLANT_CONTACT.content,
            communicatievoorkeuren: {
              ...KLANT_CONTACT.content?.communicatievoorkeuren,
              emailadressen,
            },
          },
        } as unknown as ApiResponse<KlantcontactResponseData>,
      });
    }

    it('toont elk e-mailadres met zijn eigen acties', () => {
      renderCommunicatieVoorkeuren({ emailadressen });

      const blok = getBlock('E-mailadres');
      expect(blok).toHaveTextContent('test@example.com');
      expect(blok).toHaveTextContent('tweede@example.com');
      expect(
        within(blok)
          .getAllByRole('link', { name: 'wijzig' })
          .map((link) => link.getAttribute('href'))
      ).toEqual([
        '/mijn-contact/contactgegeven-instellen/Email/1/wijzigen/email-1',
        '/mijn-contact/contactgegeven-instellen/Email/1/wijzigen/email-2',
      ]);
      expect(
        within(blok).getAllByRole('button', { name: 'verwijder' })
      ).toHaveLength(2);
    });

    it('toont een link om nog een e-mailadres toe te voegen', () => {
      renderCommunicatieVoorkeuren({ emailadressen });

      expect(
        screen.getByRole('link', { name: 'Voeg nog een e-mailadres toe' })
      ).toHaveAttribute(
        'href',
        '/mijn-contact/contactgegeven-instellen/Email/1/toevoegen'
      );
    });

    it('toont de toevoeglink niet zolang er nog geen e-mailadres is', () => {
      renderCommunicatieVoorkeuren({
        standaardContactgegevens: getStandaardContactgegevens({
          Email: createContactgegeven({ id: null, type: 'Email', value: null }),
        }),
        emailadressen: [],
      });

      expect(
        screen.queryByRole('link', { name: 'Voeg nog een e-mailadres toe' })
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Geef uw e-mailadres aan ons door' })
      ).toBeInTheDocument();
    });

    it('verwijdert alleen het gekozen e-mailadres', async () => {
      const user = userEvent.setup();
      setEmailadressenInStore();
      const deleteScope = bffApi
        .post('/services/klantcontact/contactgegeven/delete', /id=email-2/)
        .reply(200, { status: 'OK', content: null });

      renderCommunicatieVoorkeuren({ emailadressen });

      await user.click(
        within(getBlock('E-mailadres')).getAllByRole('button', {
          name: 'verwijder',
        })[1]
      );
      await user.click(screen.getByRole('button', { name: 'Ja, verwijderen' }));

      await waitFor(() => {
        expect(deleteScope.isDone()).toBe(true);
      });
      await waitFor(() => {
        expect(
          useAppStateStore
            .getState()
            .KLANT_CONTACT.content?.communicatievoorkeuren?.emailadressen?.map(
              ({ id }) => id
            )
        ).toEqual(['email-1']);
      });
    });

    describe('kanaalkeuze', () => {
      beforeEach(() => {
        setZaakvoorkeurenToggle(true);
      });

      it('biedt per zaak elk gevalideerd e-mailadres aan', async () => {
        const user = userEvent.setup();
        renderCommunicatieVoorkeuren({ zaakThemas, emailadressen });

        await user.click(
          within(getZakenRow()).getByRole('button', { name: 'wijzig' })
        );

        const group = screen.getByRole('group', {
          name: new RegExp(ZAAK_1),
        });
        expect(
          within(group)
            .getAllByRole('radio')
            .map((radio) => radio.getAttribute('value'))
        ).toEqual([
          'standaard',
          'Email:test@example.com',
          'Email:tweede@example.com',
          'Telefoonnummer:0612345678',
        ]);
      });

      it('slaat de keuze voor het tweede e-mailadres op met dat adres', async () => {
        const user = userEvent.setup();
        const createScope = bffApi
          .post('/services/klantcontact/zaakvoorkeur/set', {
            zaakIdentificatie: ZAAK_1,
            kanaal: 'Email',
            value: 'tweede@example.com',
          })
          .reply(200, {
            status: 'OK',
            content: createVoorkeur(ZAAK_1, {
              type: 'Email',
              value: 'tweede@example.com',
            }),
          });

        renderCommunicatieVoorkeuren({ zaakThemas, emailadressen });
        await user.click(
          within(getZakenRow()).getByRole('button', { name: 'wijzig' })
        );

        const group = screen.getByRole('group', {
          name: new RegExp(ZAAK_1),
        });
        await user.click(
          within(group).getByRole('radio', {
            name: 'E-mail: tweede@example.com',
          })
        );
        await user.click(
          within(group.closest('form') as HTMLFormElement).getByRole('button', {
            name: 'Opslaan',
          })
        );

        await waitFor(() => {
          expect(createScope.isDone()).toBe(true);
        });
      });
    });
  });
});
