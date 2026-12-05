import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.119.2/cors';
import postgres from 'npm:postgres@3.4.10';

const auth = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
).auth;
const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  max: 1,
  prepare: false,
  idle_timeout: 20,
});

const headers = { ...corsHeaders, 'Cache-Control': 'no-store' };
const roles = ['employee', 'manager', 'auditor', 'admin'] as const;
type Role = (typeof roles)[number];
type Body = Record<string, unknown>;

class AccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function logAccountFailure(operation: string, error: unknown) {
  if (error instanceof postgres.PostgresError) {
    console.error(operation, {
      code: error.code,
      schema: error.schema_name,
      table: error.table_name,
      column: error.column_name,
      constraint: error.constraint_name,
    });
  } else {
    console.error(
      operation,
      error instanceof Error ? error.name : typeof error,
    );
  }
}

function textField(body: Body, key: string) {
  const value = body[key];
  if (typeof value !== 'string' || value.length > 320) {
    throw new AccountError('Check the account fields and try again.');
  }
  return value.trim();
}

function userId(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  ) {
    throw new AccountError('Select a valid account.');
  }
  return value;
}

function readDetails(body: Body) {
  const role = body.role;
  if (!roles.some((allowed) => role === allowed)) {
    throw new AccountError('Select an account role.');
  }
  return {
    firstName: textField(body, 'firstName') || null,
    lastName: textField(body, 'lastName') || null,
    role: role as Role,
    managerId:
      role === 'employee' && body.managerId ? userId(body.managerId) : null,
  };
}

function readSignIn(body: Body, creating = false) {
  const email = textField(body, 'email');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AccountError('Enter a valid email address.');
  }
  const password = body.password ?? '';
  if (typeof password !== 'string' || (creating && !password)) {
    throw new AccountError('Enter a password.');
  }
  return { email, ...(password ? { password } : {}) };
}

function listAccounts() {
  return db`
    select u.id, u.email, p.first_name as "firstName", p.last_name as "lastName",
           r.role, assignment.manager_user_id as "managerId"
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.user_roles r on r.user_id = u.id
    left join lateral (
      select m.user_id as manager_user_id
      from public.employee e
      join public.manager m on m.manager_id = e.managed_by
      join public.user_roles mr on mr.user_id = m.user_id and mr.role = 'manager'
      where e.user_id = u.id and r.role = 'employee'
      order by e.employee_id
      limit 1
    ) assignment on true
    order by p.first_name nulls last, p.last_name nulls last, u.email, u.id
  `;
}

async function saveDetails(
  id: string,
  details: ReturnType<typeof readDetails>,
) {
  const { firstName, lastName, role, managerId } = details;
  await db.begin(async (sql) => {
    // Serialize role and assignment changes made through the admin page.
    await sql`select pg_advisory_xact_lock(hashtext('breadcrumbs.admin-accounts'))`;
    const [account] = await sql<{ role: Role | null }[]>`
      select r.role
      from auth.users u left join public.user_roles r on r.user_id = u.id
      where u.id = ${id} for key share of u
    `;
    if (!account) throw new AccountError('This account no longer exists.', 404);

    // Changing an admin’s role must leave another admin.
    if (account.role === 'admin' && role !== 'admin') {
      const [otherAdmin] = await sql`
        select 1 from public.user_roles where role = 'admin' and user_id <> ${id} limit 1
      `;
      if (!otherAdmin)
        throw new AccountError(
          'Assign another admin before changing the last admin’s role.',
          409,
        );
    }

    // Resolve employee assignments before changing their manager’s role.
    if (role !== 'manager') {
      const [report] = await sql`
        select 1 from public.employee e
        join public.manager m on m.manager_id = e.managed_by
        join public.user_roles r on r.user_id = e.user_id and r.role = 'employee'
        where m.user_id = ${id}
        limit 1
      `;
      if (report)
        throw new AccountError(
          'Reassign this manager’s employees before changing their role.',
          409,
        );
    }

    let managerRowId: string | null = null;
    if (managerId) {
      const [manager] = await sql`
        select user_id from public.user_roles where user_id = ${managerId} and role = 'manager'
      `;
      if (!manager || managerId === id)
        throw new AccountError('Select a current manager.', 409);

      await sql`
        insert into public.manager (user_id) select ${managerId}::uuid
        where not exists (select 1 from public.manager where user_id = ${managerId})
      `;
      const [row] = await sql<{ manager_id: string }[]>`
        select manager_id from public.manager where user_id = ${managerId} order by manager_id limit 1
      `;
      managerRowId = row.manager_id;
    }

    await sql`
      insert into public.profiles (user_id, first_name, last_name) values (${id}, ${firstName}, ${lastName})
      on conflict (user_id) do update set first_name = excluded.first_name, last_name = excluded.last_name
    `;
    await sql`
      insert into public.user_roles (user_id, role) values (${id}, ${role})
      on conflict (user_id) do update set role = excluded.role
    `;

    if (role === 'manager') {
      await sql`
        insert into public.manager (user_id) select ${id}::uuid
        where not exists (select 1 from public.manager where user_id = ${id})
      `;
    }

    const updated = await sql`
      update public.employee set managed_by = ${managerRowId} where user_id = ${id}
    `;
    if (role === 'employee' && updated.count === 0) {
      await sql`
        insert into public.employee (user_id, managed_by) values (${id}, ${managerRowId})
      `;
    }
  });
}

async function createAccount(body: Body) {
  const details = readDetails(body);
  if (details.role === 'employee' && !details.managerId) {
    throw new AccountError(
      'Select a manager before creating an employee account.',
    );
  }
  const credentials = readSignIn(body, true);
  const { data, error } = await auth.admin.createUser({
    ...credentials,
    email_confirm: true,
  });
  if (error) {
    if (error.status && error.status >= 500) {
      console.error('Supabase Auth account creation failed:', {
        code: error.code,
        status: error.status,
      });
    }
    throw new AccountError(error.message, error.status ?? 400);
  }
  if (!data.user)
    throw new AccountError('Supabase did not return the new account.', 502);

  try {
    await saveDetails(data.user.id, details);
  } catch (error) {
    if (!(error instanceof AccountError))
      logAccountFailure('Saving new account details failed:', error);

    // Roll back a new Auth account after a confirmed profile transaction failure.
    if (
      error instanceof AccountError ||
      (error instanceof postgres.PostgresError && /^(22|23)/.test(error.code))
    ) {
      const { error: rollbackError } = await auth.admin.deleteUser(
        data.user.id,
      );
      if (!rollbackError) {
        if (error instanceof AccountError) throw error;
        throw new AccountError(
          'The database rejected the account details. The incomplete sign-in account was removed.',
          409,
        );
      }
      console.error('New sign-in account cleanup failed:', {
        code: rollbackError.code,
        status: rollbackError.status,
      });
    }
    throw new AccountError(
      'The sign-in account was created. Reload the user list to check or finish its profile.',
      502,
    );
  }

  return data.user.id;
}

async function updateSignIn(id: string, body: Body) {
  const credentials = readSignIn(body);
  const { error } = await auth.admin.updateUserById(id, credentials);
  if (error) throw new AccountError(error.message, error.status ?? 400);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') {
    return Response.json(
      { message: 'Method not allowed.' },
      { status: 405, headers },
    );
  }

  try {
    const token = /^Bearer\s+(\S+)$/i.exec(
      request.headers.get('Authorization') ?? '',
    )?.[1];
    if (!token) throw new AccountError('Sign in to continue.', 401);

    const { data, error } = await auth.getUser(token);
    if (error || !data.user)
      throw new AccountError('Sign in again to continue.', 401);
    const [admin] = await db`
      select 1 from public.user_roles where user_id = ${data.user.id} and role = 'admin'
    `;
    if (!admin) {
      throw new AccountError('User administration requires admin access.', 403);
    }

    const body: Body | null = await request.json().catch(() => null);
    if (!body || typeof body !== 'object')
      throw new AccountError('Invalid request.');

    switch (body.action) {
      case 'list':
        return Response.json({ accounts: await listAccounts() }, { headers });
      case 'create':
        return Response.json(
          { id: await createAccount(body) },
          { status: 201, headers },
        );
      case 'details':
        await saveDetails(userId(body.id), readDetails(body));
        break;
      case 'sign-in':
        await updateSignIn(userId(body.id), body);
        break;
      default:
        throw new AccountError('Unknown account action.');
    }
    return Response.json({}, { headers });
  } catch (error) {
    if (error instanceof AccountError) {
      return Response.json(
        { message: error.message },
        { status: error.status, headers },
      );
    }
    logAccountFailure('Admin account operation failed:', error);
    return Response.json(
      {
        message: 'Could not complete the account operation. Please try again.',
      },
      { status: 500, headers },
    );
  }
});
