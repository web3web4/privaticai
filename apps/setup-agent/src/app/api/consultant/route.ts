import { command, read } from '../../../lib/http';
import { consultantCode, session } from '../../../lib/server';
import { consultantCommandSchema } from '../../../lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: Request) =>
  read(request, { consultantCode }, () => session.view('consultant'));

export const POST = (request: Request) =>
  command(request, { consultantCode }, consultantCommandSchema, (input) =>
    session.consultant(input),
  );
