import { command, read } from '../../../lib/http';
import { session } from '../../../lib/server';
import { customerCommandSchema } from '../../../lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = (request: Request) =>
  read(request, {}, () => session.view('customer'));

export const POST = (request: Request) =>
  command(request, {}, customerCommandSchema, (input) =>
    session.customer(input),
  );
