/**
 * The page: a client component that owns the hook and hands it to the HUD.
 *
 * There is no data to fetch on the server — the engine lives behind the API
 * routes, and this page is a shell for the live view.
 */
'use client';

import { Hud } from '../components/hud';
import { useHud } from '../components/use-hud';

export default function Page() {
  const hud = useHud();
  return <Hud hud={hud} />;
}
