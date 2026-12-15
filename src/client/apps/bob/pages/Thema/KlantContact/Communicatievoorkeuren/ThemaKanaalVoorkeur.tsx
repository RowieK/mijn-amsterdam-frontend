import { useEffect, useState } from 'react';

import {
  Alert,
  Button,
  Field,
  FieldSet,
  Paragraph,
  Radio,
} from '@amsterdam/design-system-react';

import {
  findKanaalVoorContactgegeven,
  formatZaakKanaal,
  getKanaalSleutel,
  getVerifiedZaakKanalen,
  isMobielTelefoonnummer,
} from './CommunicatieVoorkeuren-helpers.ts';
import {
  useSetThemaKanaalVoorkeur,
  useVerwijderThemaKanaalVoorkeur,
} from './useCommunicatieVoorkeuren.ts';
import type {
  ContactgegevenFrontend,
  ContactgegevenPerTypeFrontend,
  ThemaKanaalVoorkeurFrontend,
} from '../../../../../../../server/services/klantcontact/klantcontact-profieldienst-types.ts';
import { Spinner } from '../../../../../../components/Spinner/Spinner.tsx';

const STANDAARD = 'standaard';

function foutBijOpslaan(code?: number) {
  switch (code) {
    case 400:
      return 'Controleer onder Mijn contactgegevens of het gekozen e-mailadres of mobiele nummer is gevalideerd. Ververs de pagina en kies uw voorkeur opnieuw.';
    case 401:
    case 403:
      return 'Log opnieuw in en probeer uw voorkeur nogmaals op te slaan.';
    case 409:
      return 'Uw gegevens zijn intussen gewijzigd. Ververs de pagina en controleer uw keuze.';
    case 422:
      return 'U kunt dit contactgegeven nu niet gebruiken voor dit thema. Controleer uw gegevens onder Mijn contactgegevens of kies een ander gevalideerd contactgegeven.';
    case 502:
      return 'Wij konden de wijziging van uw voorkeur niet bevestigen. Ververs de pagina en controleer welke voorkeur is opgeslagen.';
    case 503:
      return 'Wij kunnen uw thema’s nu niet ophalen. Probeer het later opnieuw.';
    default:
      return 'Uw voorkeur voor dit thema kon niet worden opgeslagen. Probeer het later opnieuw.';
  }
}

// De waarde `standaard`, of de sleutel van een kanaal (getKanaalSleutel).
type Keuze = string;

type ThemaKanaalVoorkeurProps = {
  themaId: string;
  themaTitel: string;
  standaardContactgegevens: ContactgegevenPerTypeFrontend | null;
  emailadressen?: ContactgegevenFrontend[];
  voorkeur?: ThemaKanaalVoorkeurFrontend;
  tegenstrijdig?: boolean;
};

// Eén kanaalkeuze voor alle zaken van een thema.
export function ThemaKanaalVoorkeur({
  themaId,
  themaTitel,
  standaardContactgegevens,
  emailadressen,
  voorkeur,
  tegenstrijdig,
}: ThemaKanaalVoorkeurProps) {
  const kanalen = getVerifiedZaakKanalen(
    standaardContactgegevens,
    emailadressen
  ).filter(
    ({ type, value }) => type === 'Email' || isMobielTelefoonnummer(value)
  );

  // Net als bij een zaak is de themakeuze een eigen adres met dezelfde waarde als een standaardadres.
  const huidigKanaal = voorkeur
    ? findKanaalVoorContactgegeven(kanalen, voorkeur.contactgegeven)
    : undefined;
  const huidigeKeuze: Keuze | null = tegenstrijdig
    ? null
    : !voorkeur
      ? STANDAARD
      : ((huidigKanaal && getKanaalSleutel(huidigKanaal)) ?? null);

  const [keuze, setKeuze] = useState<Keuze | null>(huidigeKeuze);
  const [isSaved, setIsSaved] = useState(false);
  const [smsMislukt, setSmsMislukt] = useState(false);
  const [foutmelding, setFoutmelding] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    setKeuze(huidigeKeuze);
  }, [huidigeKeuze]);

  const { fetch: setVoorkeur, isLoading: isSaving } = useSetThemaKanaalVoorkeur(
    (response) => {
      if (response.status !== 'OK') {
        setFoutmelding(
          foutBijOpslaan(
            response.status === 'ERROR' ? response.code : undefined
          )
        );
        return;
      }
      setSmsMislukt(!!response.content.smsBevestigingMislukt);
      setIsSaved(true);
    },
    themaId
  );
  const verwijderVoorkeur = useVerwijderThemaKanaalVoorkeur(themaId);

  const isBusy = isSaving || isDeleting;
  const isChanged = keuze !== null && keuze !== huidigeKeuze;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy || !isChanged) {
      return;
    }
    setSmsMislukt(false);
    setIsSaved(false);
    setFoutmelding(null);

    if (keuze === STANDAARD) {
      setIsDeleting(true);
      const response = await verwijderVoorkeur();
      setIsDeleting(false);
      setIsSaved(response.status === 'OK');
      if (response.status !== 'OK') {
        setFoutmelding(
          foutBijOpslaan(
            response.status === 'ERROR' ? response.code : undefined
          )
        );
      }
      return;
    }

    const kanaal = kanalen.find((k) => getKanaalSleutel(k) === keuze);

    if (kanaal) {
      setVoorkeur({
        payload: { themaId, kanaal: kanaal.type, value: kanaal.value },
      });
    }
  }

  const name = `themavoorkeur-${themaId}`;

  return (
    <form onSubmit={handleSubmit} className="ams-mb-l">
      <Paragraph className="ams-mb-m">
        Uw keuze geldt voor alle huidige en toekomstige zaken binnen dit thema.
      </Paragraph>
      <FieldSet legend={`Alle zaken van ${themaTitel}`}>
        {tegenstrijdig && !isSaved && (
          <Paragraph className="ams-mb-s">
            Er staan meerdere voorkeuren voor dit thema. Kies opnieuw hoe u
            berichten wilt ontvangen.
          </Paragraph>
        )}
        {voorkeur && (
          <Paragraph size="small" className="ams-mb-s">
            Huidige keuze: {formatZaakKanaal(voorkeur.contactgegeven)}
            {!voorkeur.contactgegeven.isVerified && ' (nog niet gevalideerd)'}
          </Paragraph>
        )}
        <Field>
          <Radio
            disabled={isBusy}
            name={name}
            value={STANDAARD}
            checked={keuze === STANDAARD}
            onChange={() => {
              setKeuze(STANDAARD);
              setIsSaved(false);
              setFoutmelding(null);
            }}
          >
            Standaardinstelling gebruiken
          </Radio>
        </Field>
        {kanalen.map((kanaal) => (
          <Field key={getKanaalSleutel(kanaal)}>
            <Radio
              disabled={isBusy}
              name={name}
              value={getKanaalSleutel(kanaal)}
              checked={keuze === getKanaalSleutel(kanaal)}
              onChange={() => {
                setKeuze(getKanaalSleutel(kanaal));
                setIsSaved(false);
                setFoutmelding(null);
              }}
            >
              {formatZaakKanaal(kanaal)}
            </Radio>
          </Field>
        ))}
      </FieldSet>
      {kanalen.length === 0 ? (
        <Paragraph size="small" className="ams-mb-s">
          U heeft nog geen gevalideerd e-mailadres of mobiel telefoonnummer.
          Stel dit eerst in onder Mijn contactgegevens.
        </Paragraph>
      ) : (
        !kanalen.some(({ type }) => type === 'Telefoonnummer') && (
          <Paragraph size="small" className="ams-mb-s">
            Wilt u sms ontvangen? Valideer dan eerst uw mobiele telefoonnummer
            onder Mijn contactgegevens.
          </Paragraph>
        )
      )}
      {isBusy ? (
        <Paragraph>
          <Spinner /> Bezig met opslaan...
        </Paragraph>
      ) : (
        <Button type="submit" disabled={!isChanged}>
          Opslaan
        </Button>
      )}
      {isSaved && (
        <Alert
          className="ams-mt-s"
          heading="Voorkeur opgeslagen"
          headingLevel={4}
        >
          <Paragraph>
            Uw voorkeur voor alle zaken van {themaTitel} is bijgewerkt.
          </Paragraph>
          {smsMislukt && (
            <Paragraph>
              Wij konden de bevestiging per sms niet versturen.
            </Paragraph>
          )}
        </Alert>
      )}
      {foutmelding && (
        <Alert
          className="ams-mt-s"
          severity="error"
          heading="Opslaan mislukt"
          headingLevel={4}
        >
          <Paragraph>{foutmelding}</Paragraph>
        </Alert>
      )}
    </form>
  );
}
