/**
 * What the ring is doing while it is worn.
 *
 * Two things a person pairing a ring needs to see at once: what each button does
 * now, and what the browser really received when it was pressed. The log is what
 * turns pairing from a guess into a check — press a button, read the code, write
 * that code into the map below it.
 *
 * Nothing here is a control: the map is written on the Ring page, because the
 * panel is the view a person wears the ring in.
 */
'use client';

import type { RemoteBridge } from './use-remote';
import { Note, Section } from './ui';

export function RemotePanel({ remote }: { remote: RemoteBridge }) {
  return (
    <Section
      title="Wearing it now"
      description="What this browser answers a press with, and the keys it has received since the page opened."
      aside={
        <span className="text-[0.8rem] text-muted">
          {remote.capturing
            ? 'the setup is asking'
            : remote.active
              ? 'listening'
              : 'no ring chosen'}
        </span>
      }
    >
      {remote.active ? (
        <>
          {remote.capturing && (
            <Note>
              The setup below is waiting for you to press one button. Keys do
              not drive the page while it waits: answer it, or press Escape to
              let the page go back to normal.
            </Note>
          )}
          <p className="mt-0 text-[0.85rem]">
            {remote.settings.profile === 'custom'
              ? 'Custom map'
              : remote.mapping.length > 0
                ? 'Built-in map'
                : 'No button is bound yet'}
            {remote.cueDescription
              ? ` · a press answers with ${remote.cueDescription}`
              : ''}
            .
          </p>
          {remote.mapping.length > 0 && (
            <ul className="my-0 ml-0 list-none space-y-1 p-0 text-[0.85rem]">
              {remote.mapping.map((line) => {
                const [button, ...rest] = line.split(' — ');
                return (
                  <li key={line}>
                    <code className="rounded bg-raised px-1">{button}</code> —{' '}
                    {rest.join(' — ')}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <Note>
          This browser has no ring chosen. Pick one under “Ring remote” below,
          then press a button on the ring: it appears in the list here as soon
          as it arrives.
        </Note>
      )}

      {remote.notices.length > 0 && (
        <ul className="my-2 ml-4 text-[0.85rem] text-error">
          {remote.notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      )}

      {remote.log.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="mt-0 text-[0.85rem] text-muted">Last keys</h3>
          <ul className="my-0 ml-0 list-none space-y-1 p-0 font-mono text-[0.8rem]">
            {remote.log
              .slice()
              .reverse()
              .map((line) => (
                <li key={line.id}>{line.text}</li>
              ))}
          </ul>
          <Note>
            Newest first. Turn the key logger off below once the map is right.
          </Note>
        </div>
      )}
    </Section>
  );
}
