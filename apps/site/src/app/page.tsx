import { Screenshot } from '@/components/screenshot';

const REPO = 'https://github.com/web3web4/privaticai';
const ISSUES = `${REPO}/issues`;
const VOICE_DOC = `${REPO}/blob/main/docs/SPEECH-LANGUAGES.md`;
const ARCH_DOC = `${REPO}/blob/main/docs/ARCHITECTURE.md`;

/**
 * The alt texts are the deliverable for the three pictures, not the captions
 * under them: a screen reader announces the alt text and nothing else, so the
 * sentence the product spoke inside the picture belongs in it, and so does the
 * fact that the scene was drawn rather than filmed.
 */
const TERMINAL_ALT = [
  'A terminal window running the tool. A short header names the frame source, the',
  'model, the language, the voice and the keys. Under it, four sentences the tool',
  'spoke are listed one under the other, each with the time it was produced:',
  '“A dark rectangle sits at 6 o’clock, with a gray bar above it at 9 o’clock.”,',
  '“A tall brown door stands at 6 o’clock, centered ahead of you.”, “A blue',
  'rectangular object stands at 6 o’clock, topped by a beige circle.” and “A red',
  'rectangle with a pink top edge sits at 6 o’clock on a gray surface.” The last',
  'line reports the running state. Every scene in those sentences is drawn by the',
  'program; nothing was filmed.',
].join(' ');

const WEB_ALT = [
  'The browser page, on the Live section. The left card shows the picture last',
  'processed: a drawn scene, a tall brown door standing on a gray floor. The card',
  'beside it holds the sentence the tool spoke about that picture, in large type:',
  '“A tall brown door stands at 6 o’clock, centered ahead of you.” Below the',
  'sentence, the name of the model, how long the answer took and which picture it',
  'was. Under both cards is the question you can type, and a button that answers',
  'it about the current picture.',
].join(' ');

const PHONE_ALT = [
  'The same browser page on a phone. The name of the tool and the running state',
  'are at the top, the list of sections is below them, and the buttons are full',
  'width and tall enough to press with a thumb. The text is the same size it is',
  'on a desktop screen; only the number of columns changes.',
].join(' ');

export default function Page() {
  return (
    <>
      <a
        href="#top"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-card focus:bg-accent focus:px-4 focus:py-2 focus:font-strong focus:text-on-accent"
      >
        Skip to the main text
      </a>

      <header className="border-line border-b">
        <div className="mx-auto flex max-w-4xl flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-gutter py-4">
          <p className="font-strong text-title">
            Privatic<span className="text-accent">Eye</span>
          </p>
          {/* A row of links, not a sentence: `link-row` gives each one the
              24 px minimum target size that an inline link is allowed to skip. */}
          <nav
            aria-label="Site"
            className="text-meta text-muted"
          >
            <ul className="link-row">
              <li>
                <a href="https://privaticai.com">Privatic AI</a>
              </li>
              <li>
                <a href={REPO}>Source code</a>
              </li>
              <li>
                <a href={ISSUES}>Ask a question</a>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main
        id="top"
        className="mx-auto grid max-w-4xl gap-16 px-gutter py-12 pb-20"
      >
        {/* 1 — the slogan, then one sentence about the product. */}
        <section
          aria-labelledby="intro"
          className="grid gap-5"
        >
          <h1
            id="intro"
            className="font-strong text-balance text-wordmark"
          >
            Privatic<span className="text-accent">Eye</span>
          </h1>
          <p className="font-lead text-balance text-slogan">
            Your camera. Your model. Nobody else&rsquo;s cloud.
          </p>
          <p className="measure text-lead">
            A camera, a small vision model that runs on your own computer, and
            one short sentence spoken out loud about what is in front of you. It
            is for blind and low-vision users who want a description of a room
            without sending pictures of that room to someone else&rsquo;s
            server.
          </p>
          <p className="measure text-meta text-muted">
            Nothing to sign up for. Nothing to send. The pictures stay on the
            machine you are reading this on.
          </p>
        </section>

        {/* 2 — what it is like to use it. */}
        <section
          aria-labelledby="using"
          className="grid gap-4"
        >
          <h2 id="using">What it is like to use</h2>
          <div className="measure grid gap-4">
            <p>
              You open the page on your own machine and press{' '}
              <strong>Start</strong>. A second later you hear one sentence:
            </p>
            <p className="panel font-lead px-panel py-3 text-slogan">
              &ldquo;A tall brown door stands at 6 o&rsquo;clock, centered ahead
              of you.&rdquo;
            </p>
            <p>
              You keep the laptop or the phone where it is and ask the next
              thing with one key. <kbd>g</kbd> describes the whole scene.{' '}
              <kbd>r</kbd> reads the text in front of you. <kbd>f</kbd> looks
              for a door. <kbd>p</kbd> looks for a person. <kbd>s</kbd>{' '}
              describes the people. <kbd>h</kbd> checks for hazards.{' '}
              <kbd>a</kbd> answers the question you typed. <kbd>space</kbd>{' '}
              takes another look right now, <kbd>m</kbd> stops the talking and{' '}
              <kbd>q</kbd> quits. On the web page each of those is a button too.
            </p>
            <p className="text-meta text-muted">
              One sentence at a time, about the picture it is looking at now. It
              reads the room and stops there; what the sentence means is your
              call.
            </p>
          </div>
        </section>

        {/* 3 — proof: the real interface, over drawn scenes. */}
        <section
          aria-labelledby="proof"
          className="grid gap-6"
        >
          <h2 id="proof">What it actually shows</h2>
          <p className="measure">
            These are the real screens, not drawings of them. Every one was
            taken from a run of the built-in <code>demo</code> source, which
            draws simple shapes instead of using a camera. So there is no room,
            no document and no face in any of them — including no face of the
            person who took the screenshot. Running that way is normal, not a
            special mode: no camera, no permission dialogs, nothing to allow.
          </p>
          <Screenshot
            src="/screenshots/web-caption.png"
            width={1644}
            height={1042}
            alt={WEB_ALT}
            caption="The browser page: the picture last processed, and the sentence about it."
          />
          <Screenshot
            src="/screenshots/terminal.png"
            width={1948}
            height={934}
            alt={TERMINAL_ALT}
            caption="The terminal: the same engine, four sentences, and the keys printed in the header."
          />
          <Screenshot
            src="/screenshots/web-phone.png"
            width={1170}
            height={2340}
            alt={PHONE_ALT}
            caption="The same page on a phone. The type does not get smaller on a small screen."
          />
        </section>

        {/* 4 — how it works. */}
        <section
          aria-labelledby="how"
          className="grid gap-4"
        >
          <h2 id="how">How it works</h2>
          <ol className="measure grid list-decimal gap-3 pl-6">
            <li>
              Your camera. The built-in camera, a USB camera, a folder of
              pictures, or the drawn scenes. It works with the camera you
              already own.
            </li>
            <li>
              A vision model you run yourself, through{' '}
              <a href="https://ollama.com">Ollama</a>, on the same machine. The
              default is a small model of about two gigabytes that you download
              once.
            </li>
            <li>
              One short sentence, written for the mode you chose and spoken by
              the voices your operating system already has.
            </li>
          </ol>
          <div className="measure grid gap-3">
            <p>
              It answers in <strong>English</strong>, <strong>German</strong>,{' '}
              <strong>Arabic</strong> and <strong>Turkish</strong>. Arabic is
              laid out right to left. Each language needs a voice installed on
              your machine, and <a href={VOICE_DOC}>the voice guide</a> says
              what to install on macOS, Windows, Linux and in a browser.
            </p>
            <p>
              Only the finished sentence is spoken. The model&rsquo;s working
              steps are kept out of the speech path by design, so you never hear
              a half-formed guess. An answer that was refused, written in the
              wrong script, or too long to be a real answer is not spoken as if
              it were one; the screen says what went wrong instead.
            </p>
            <p className="text-meta text-muted">
              Every step happens on your machine: the capture, the model, the
              text and the voice. No account, no key to buy, no usage report.
            </p>
          </div>
        </section>

        {/* 5 — install. */}
        <section
          aria-labelledby="install"
          className="grid gap-5"
        >
          <h2 id="install">Install it</h2>
          <p className="measure">
            The tool is not on npm yet and there is no hosted version to try.
            You build it from the <a href={REPO}>public repository</a>, which
            takes a few minutes. It needs Node 20.9 or newer,{' '}
            <a href="https://ffmpeg.org">ffmpeg</a> for the camera, and{' '}
            <a href="https://ollama.com">Ollama</a> with one vision model.
          </p>
          <div className="grid gap-6 page:grid-cols-2">
            <div className="panel grid gap-3 p-panel">
              <h3>In a terminal</h3>
              <pre className="font-mono text-meta">
                <code>{`corepack enable
git clone ${REPO}.git
cd privaticai
pnpm install
pnpm build
pnpm check      # ffmpeg, Ollama, the model, the camera, a voice
pnpm demo       # drawn scenes: no camera, no permissions
pnpm start      # the camera you already own`}</code>
              </pre>
              <p className="text-meta text-muted">
                <code>pnpm check</code> names each thing it tests and prints a
                suggested fix under anything that fails.{' '}
                <code>pnpm run once -- --plain</code> takes one picture, prints
                one sentence and exits.
              </p>
            </div>
            <div className="panel grid gap-3 p-panel">
              <h3>As a web page</h3>
              <pre className="font-mono text-meta">
                <code>{`pnpm --filter @web3web4/privatic-web build
pnpm --filter @web3web4/privatic-web start`}</code>
              </pre>
              <p className="text-meta text-muted">
                Then open <code>http://127.0.0.1:3000</code> on that same
                machine. The server binds to that machine only, so nothing else
                on your network can open your camera. The page holds the modes,
                the language and the voice, a spoken conversation between two
                languages, and an optional record of every picture and answer.
              </p>
            </div>
          </div>
          <p className="measure text-meta text-muted">
            Verified on macOS on Apple silicon. Windows and Linux are built for
            but not yet verified on real hardware, so treat them as
            likely-to-work rather than tested.
          </p>
        </section>

        {/* 6 — where to go next. */}
        <section
          aria-labelledby="links"
          className="grid gap-4"
        >
          <h2 id="links">Read more, or ask</h2>
          <ul className="measure grid gap-2">
            <li>
              <a href={REPO}>The repository</a> — the code, the README, and the
              requirements and design decisions behind it.
            </li>
            <li>
              <a href={ARCH_DOC}>The architecture</a> — the data flow, and what
              a port to a phone has to implement.
            </li>
            <li>
              <a href={VOICE_DOC}>The voice guide</a> — which voice to install
              for each language on each operating system.
            </li>
            <li>
              <a href={ISSUES}>Open an issue</a> — there is no contact form on
              this page and no address to write to. A form would be one more
              place that holds something about you.
            </li>
          </ul>
        </section>

        {/* 7 — the one promise this page has to keep. */}
        <section
          aria-labelledby="yours"
          className="panel measure grid gap-3 p-panel"
        >
          <h2 id="yours">The program runs only on your machine</h2>
          <p>
            The camera, the model and the voice all run on the computer in front
            of you. This website is a page of text and three pictures: no
            account, no sign-in, no analytics, nothing stored about what you do
            here, and it never asks for your camera. When you want the picture,
            you run the program yourself, and it listens only on your own
            address, <code>127.0.0.1</code>.
          </p>
        </section>
      </main>

      <footer className="border-line border-t">
        <div className="mx-auto grid max-w-4xl gap-2 px-gutter py-8 text-meta text-muted">
          <p>
            <strong className="text-fg">PrivaticEye</strong> is the product of{' '}
            <a href="https://privaticai.com">Privatic AI</a>. Spoken as
            &ldquo;Privatic Eye&rdquo;.
          </p>
          <ul className="link-row">
            <li>
              <a href={REPO}>Source</a>
            </li>
            <li>
              <a href={ISSUES}>Issues</a>
            </li>
            <li>
              <a href={VOICE_DOC}>Voices</a>
            </li>
          </ul>
        </div>
      </footer>
    </>
  );
}
