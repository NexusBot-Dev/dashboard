import type { APIRoute } from 'astro';
import { clearAllSessions } from '../../lib/session';

// „Überall abmelden“: alle Sessions dieses Discord-Nutzers löschen und die Tokens bei Discord widerrufen
export const POST: APIRoute = async ({ cookies, redirect }) => {
  await clearAllSessions(cookies);
  return redirect('/');
};
