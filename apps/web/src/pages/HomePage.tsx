import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import logo from '../assets/PoligonLogoText.png';
import logoWhite from '../assets/PoligonLogoTextWhite.png';
import { useI18n } from '../lib/i18n';
import { useSession } from '../lib/session';
import { useTheme } from '../lib/theme';
import { PlusIcon } from '../ui/icons';

type Section = { id: string; title: string; body: ReactNode };

export function HomePage() {
  const { t } = useI18n();
  const { user } = useSession();
  const { effective } = useTheme();

  const sections: Section[] = [
    {
      id: 'start',
      title: t('Kako započeti', 'Getting started'),
      body: (
        <ol>
          <li>
            {t(
              'Prijavite se Google računom ili emailom i lozinkom.',
              'Sign in with Google or with email and password.',
            )}
          </li>
          <li>
            {t(
              'Mentor na stranici Dokumenti otvara dokument, odabire vrstu rada i dodaje studente.',
              'On the Documents page a mentor opens a document, picks its type and adds the students.',
            )}
          </li>
          <li>
            {t(
              'Svi članovi uređuju istovremeno i vide tuđe kursore.',
              'All members edit at once and see each other’s cursors.',
            )}
          </li>
          <li>
            {t(
              'Kompajlirajte (Ctrl+E ili gumb), pregledajte PDF i spremite verziju kad ste zadovoljni.',
              'Compile (Ctrl+E or the button), check the PDF and save a version when you are happy.',
            )}
          </li>
        </ol>
      ),
    },
    {
      id: 'roles',
      title: t('Uloge i ovlasti', 'Roles and permissions'),
      body: (
        <>
          <p>
            {t(
              'Globalne uloge su korisnik, student, mentor i administrator. Na svakom dokumentu postoje i uloge vlasnik, mentor, urednik i čitatelj.',
              'Global roles are user, student, mentor and administrator. Each document also has owner, mentor, editor and viewer roles.',
            )}
          </p>
          <ul>
            <li>
              {t(
                'Vlasnik upravlja članovima, predaje rad i sprema verzije.',
                'The owner manages members, submits the work and saves versions.',
              )}
            </li>
            <li>
              {t(
                'Mentor mijenja status, ocjenjuje i zadaje zadatke.',
                'The mentor changes the status, grades and assigns tasks.',
              )}
            </li>
            <li>
              {t(
                'Urednik uređuje tekst dok rad nije završen.',
                'An editor edits the text until the work is finished.',
              )}
            </li>
            <li>{t('Čitatelj samo pregledava.', 'A viewer can only read.')}</li>
          </ul>
        </>
      ),
    },
    {
      id: 'editor',
      title: t('LaTeX uređivač i kompajliranje', 'LaTeX editor and compilation'),
      body: (
        <ul>
          <li>
            {t(
              'Isticanje sintakse, automatsko dovršavanje naredbi i okruženja.',
              'Syntax highlighting, completion of commands and environments.',
            )}
          </li>
          <li>
            {t(
              'Greške iz LaTeX loga prikazane su uz redak u kojem su nastale.',
              'Errors from the LaTeX log are shown next to the line that caused them.',
            )}
          </li>
          <li>
            {t(
              'Slike i .bib datoteke dodaju se u dokument i koriste po imenu.',
              'Images and .bib files are uploaded to the document and used by name.',
            )}
          </li>
          <li>
            {t(
              'Naredba \\insertimage otvara popis slika dokumenta i umeće odabranu.',
              'The \\insertimage command lists the document’s images and inserts the chosen one.',
            )}
          </li>
          <li>
            {t(
              'Prečaci: Ctrl+S provjerava jesu li sve izmjene spremljene (spremaju se same), Ctrl+E kompajlira, Tab prihvaća prijedlog.',
              'Shortcuts: Ctrl+S checks that every change is saved (saving is automatic), Ctrl+E compiles, Tab accepts a suggestion.',
            )}
          </li>
          <li>
            {t(
              'Poligon pamti gdje ste stali: zadnju stranicu, otvoreni dokument i položaj kursora.',
              'Poligon remembers where you left off: the last page, the open document and the cursor position.',
            )}
          </li>
          <li>
            {t(
              'Verzije čuvaju tekst i PDF; svaku je moguće vratiti.',
              'Versions keep the text and the PDF; any of them can be restored.',
            )}
          </li>
        </ul>
      ),
    },
    {
      id: 'collab',
      title: t('Suradnja u stvarnom vremenu', 'Real-time collaboration'),
      body: (
        <p>
          {t(
            'Izmjene se spajaju bez sukoba (CRDT), pa nitko ne gubi tekst ni kad se veza prekine. Kursori i odabiri ostalih urednika vidljivi su u njihovim bojama.',
            'Edits merge without conflicts (CRDT), so nobody loses text even when the connection drops. Other editors’ cursors and selections show in their colours.',
          )}
        </p>
      ),
    },
    {
      id: 'tasks',
      title: t('Zadaci i poruke', 'Tasks and messages'),
      body: (
        <p>
          {t(
            'Zadaci mogu biti vezani uz dokument ili osobni, s rokovima u kalendaru. Poruke stižu odmah, a ikona razgovora u donjem desnom kutu prikazuje nepročitane.',
            'Tasks can belong to a document or be personal, with due dates on a calendar. Messages arrive instantly and the chat icon in the bottom-right corner shows unread ones.',
          )}
        </p>
      ),
    },
    {
      id: 'workflow',
      title: t('Tijek rada dokumenta', 'Document workflow'),
      body: (
        <p>
          {t(
            'Skica → predano → u pregledu → završeno → ocijenjeno. Nakon završetka tekst se zaključava, a promjene statusa bilježe se u povijesti.',
            'Draft → submitted → under review → finished → graded. Once finished the text is locked, and every status change is recorded in the history.',
          )}
        </p>
      ),
    },
    {
      id: 'playground',
      title: 'Playground',
      body: (
        <p>
          {t(
            'Isprobajte LaTeX bez prijave. Gosti imaju ograničen broj kompajliranja dnevno, a tekst ostaje spremljen u pregledniku.',
            'Try LaTeX without signing in. Guests get a limited number of compiles per day, and the text stays saved in the browser.',
          )}{' '}
          <Link to="/playground">{t('Otvori Playground', 'Open the Playground')}</Link>
        </p>
      ),
    },
  ];

  return (
    <main className="page">
      <section className="card hero">
        <img src={effective === 'dark' ? logoWhite : logo} alt="Poligon" className="hero__logo" />
        <p className="hero__lead">
          {t(
            'Platforma za suradničko pisanje akademskih LaTeX dokumenata',
            'Collaborative LaTeX document platform for academic work',
          )}
        </p>
        <div className="row hero__cta">
          {user ? (
            <Link to="/documents" className="btn btn--primary">
              {t('Moji dokumenti', 'My documents')}
            </Link>
          ) : (
            <Link to="/login" className="btn btn--primary">
              {t('Prijava / Registracija', 'Login / Register')}
            </Link>
          )}
          <Link to="/playground" className="btn btn--ghost">
            {t('Isprobaj Playground', 'Try the Playground')}
          </Link>
        </div>
      </section>
      <div className="accordion">
        {sections.map((s, i) => (
          <Accordion key={s.id} title={s.title} index={i}>
            {s.body}
          </Accordion>
        ))}
      </div>
    </main>
  );
}

function Accordion({
  title,
  index,
  children,
}: {
  title: string;
  index: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section
      className={`card accordion__item${open ? ' is-open' : ''}`}
      style={{ '--i': index } as CSSProperties}
    >
      <button
        className="accordion__head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{title}</span>
        <PlusIcon className="accordion__icon" />
      </button>
      {/* Always rendered so opening and closing can animate; inert while closed. */}
      <div id={bodyId} className="accordion__panel" inert={!open}>
        <div className="accordion__inner">
          <div className="accordion__body">{children}</div>
        </div>
      </div>
    </section>
  );
}
