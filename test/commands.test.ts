import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { fileName } from '../src/commands/documents.ts';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from '../src/main.ts';
import { SECRETS } from './fake-core.ts';
import { LINUX, MAC, type Computer } from './memory-helper.ts';
import { world } from './world.ts';

async function signedIn(computer: Computer = MAC, locale?: string) {
  const w = world(computer, locale === undefined ? {} : { locale });
  await w.signIn(['login'], computer.platform === 'linux' ? { answers: [locale?.startsWith('es') === true ? 'sí' : 'yes'] } : {});
  return w;
}

describe('reading (FUNCTIONAL §104.3)', () => {
  it('lists documents as a table, and as JSON for scripts', async () => {
    const w = await signedIn();
    const { out, exit } = await w.unidy(['documents', 'list']);
    expect(exit).toBe(EXIT_OK);
    expect(out).toEqual(['Name        Kind      Expires     Id', 'Lease 2026  lease     2027-01-31  d1', 'Passport    passport              d2']);
    expect(JSON.parse((await w.unidy(['documents', 'list', '--json'])).out.join(''))).toEqual({
      documents: [
        { id: 'd1', name: 'Lease 2026', kind: 'lease', expires_on: '2027-01-31' },
        { id: 'd2', name: 'Passport', kind: 'passport' },
      ],
    });
  });

  it('shows details, contacts, cards and shares', async () => {
    const w = await signedIn();
    expect((await w.unidy(['details', 'show'])).out).toEqual([
      'Name                               Ana Pérez',
      'Birth date                         1990-05-04',
      'Emails',
      '  ana@example.com                  home',
      'Phone numbers',
      '  +34 600 000 000',
      'Addresses',
      '  Calle Mayor 1, 28013 Madrid, ES  home',
    ]);
    expect((await w.unidy(['contacts', 'list'])).out).toEqual([
      'Name           Phone numbers             Emails              Id',
      'Joseph García  +34 611 111 111 (mobile)  joseph@example.com  c1',
      'Marta Soler                                                  c2',
    ]);
    expect((await w.unidy(['contacts', 'list', 'marta'])).out).toHaveLength(2);
    w.core.contactsPage = 1;
    expect((await w.unidy(['contacts', 'list'])).out.at(-1)).toBe('There are more. Add the start of a name, or a whole phone number or email, to find one.');
    w.core.contactsPage = 1000;
    expect((await w.unidy(['contacts', 'list', 'nobody'])).out).toEqual(['None of your contacts is called nobody. See them with `unidy contacts list`.']);
    expect((await w.unidy(['card', 'list'])).out).toEqual(['Name  Id', 'Work  k1']);
    expect((await w.unidy(['card', 'show', 'work'])).out).toEqual(['Work', 'Phone numbers', '  +34 622 222 222', 'Emails', '  ana@work.example', 'Links', '  https://ana.example  Website']);
    expect((await w.unidy(['share', 'list'])).out).toEqual([
      'Document    Shared with        Shared on   Ends on     Id',
      'Lease 2026  Joseph García      2026-11-20  2026-12-20  s7',
      'Passport    marta@example.com  2026-12-01              s8',
    ]);
  });

  it('puts no id but one of core\'s shape into an address', async () => {
    const w = world();
    await w.signIn(['mcp', 'login']);
    const a = agent(w);
    const dots = await a.call('read_document', { document_id: '..' });
    const slash = await a.call('save_contact', { contact_id: '../x', first_name: 'Eva' });
    const done = await a.end();
    expect(done.text(dots)).toBe('There is no document with this id. Use list_documents to find it.');
    expect(done.text(slash)).toBe('There is no contact with this id. Use list_contacts to find it.');
    expect(w.api.calls).toEqual([]);
  });

  it('never prints a value Unidy should not have sent', async () => {
    const w = await signedIn();
    const shown: string[] = [];
    for (const argv of [['details', 'show'], ['documents', 'list'], ['contacts', 'list'], ['card', 'list'], ['card', 'show', 'k1'], ['share', 'list']]) {
      shown.push(...(await w.unidy(argv)).out, ...(await w.unidy([...argv, '--json'])).out);
    }
    for (const secret of Object.values(SECRETS)) expect(shown.join('\n')).not.toContain(secret);
  });

  it('prints names without their control characters', async () => {
    const w = await signedIn();
    w.core.more = [{ id: 'd5', name: 'Will\u001b[2J‮ 2026\n', kind: 'will' }];
    const { out } = await w.unidy(['documents', 'list']);
    expect(out[3]).toBe('Will [2J  2026  will                  d5');
  });

  it('finds a thing by its id, its name or a part only one has, and never guesses', async () => {
    const w = await signedIn();
    w.core.more = [{ id: 'd4', name: 'Lease 2025', kind: 'lease' }];
    for (const typed of ['d2', 'passport', 'PASS']) expect((await w.unidy(['documents', 'get', typed])).exit, typed).toBe(EXIT_OK);
    const several = await w.unidy(['documents', 'get', 'lease']);
    expect(several.exit).toBe(EXIT_FAILED);
    expect(several.err).toEqual(['Several match lease. Run the command again with the id of the one you mean:\n  Lease 2026  d1\n  Lease 2025  d4']);
    expect((await w.unidy(['documents', 'get', 'deed'])).err).toEqual(['None of your documents is called deed. See them with `unidy documents list`.']);
    expect((await w.unidy(['documents', 'get'])).exit).toBe(EXIT_USAGE);
  });

  it('saves a document in this folder, for this user only, never over another file nor outside it', async () => {
    const w = await signedIn();
    const first = await w.unidy(['documents', 'get', 'd1']);
    expect(first.out).toEqual(['Saved Lease 2026 as Lease 2026.pdf, in this folder.']);
    expect(readFileSync(join(w.cwd, 'Lease 2026.pdf'), 'utf8')).toBe('%PDF-1.7 file');
    expect(statSync(join(w.cwd, 'Lease 2026.pdf')).mode & 0o777).toBe(0o600);
    writeFileSync(join(w.cwd, 'Lease 2026.pdf'), 'mine');
    expect((await w.unidy(['documents', 'get', 'd1'])).out).toEqual(['Saved Lease 2026 as Lease 2026 (2).pdf, in this folder.']);
    expect(readFileSync(join(w.cwd, 'Lease 2026.pdf'), 'utf8')).toBe('mine');

    w.core.more = [{ id: 'evil', name: 'Evil', kind: 'other' }];
    const json = JSON.parse((await w.unidy(['documents', 'get', 'evil', '--json'])).out.join('')) as { files: string[] };
    expect(json.files).toEqual([join(w.cwd, 'ssh authorized_keys.pdf')]);
    expect(readdirSync(w.cwd).sort()).toEqual(['Lease 2026 (2).pdf', 'Lease 2026.pdf', 'ssh authorized_keys.pdf']);
  });

  it('saves every file of a document, and says when it has none', async () => {
    const w = await signedIn();
    w.core.more = [{ id: 'two', name: 'Identity card', kind: 'id_card' }];
    expect((await w.unidy(['documents', 'get', 'two'])).out).toEqual([
      'Saved Identity card as Front.pdf, in this folder.',
      'Saved Identity card as Back.pdf, in this folder.',
    ]);
    w.core.documentFiles = async () => [];
    const none = await w.unidy(['documents', 'get', 'two']);
    expect(none.exit).toBe(EXIT_FAILED);
    expect(none.err).toEqual(['Identity card has no file to save.']);
  });

  it('names a file as it can be named on every system, with the extension of its type (H6-3)', () => {
    for (const [given, type, saved] of [
      ['Lease 2026.pdf', 'application/pdf', 'Lease 2026.pdf'],
      ['CON.pdf', 'application/pdf', 'document CON.pdf'],
      ['nul', 'application/octet-stream', 'document nul'],
      ['com1.txt', 'text/plain', 'document com1.txt'],
      ['LPT9', 'image/png', 'document LPT9.png'],
      ['report. . ', 'application/octet-stream', 'report'],
      ['scan.exe', 'image/jpeg', 'scan.jpg'],
      ['invoice', 'application/pdf', 'invoice.pdf'],
      ['../..', 'application/pdf', 'document.pdf'],
      ['', 'application/octet-stream', 'document'],
    ] as const) {
      expect(fileName(given, type), given).toBe(saved);
    }
  });

  it('leaves a document behind its PIN to the Unidy app', async () => {
    const w = await signedIn();
    w.core.more = [{ id: 'd3', name: 'Will', kind: 'will' }];
    const { exit, err } = await w.unidy(['documents', 'get', 'will']);
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual(['This document opens with its PIN, in the Unidy app.']);
    expect(readdirSync(w.cwd)).toEqual([]);
  });

  it('says what Unidy answered when it said no', async () => {
    const w = await signedIn();
    for (const [status, body, message] of [
      [429, {}, 'Unidy is answering many requests from you just now. Try again in a minute.'],
      [500, {}, 'Unidy could not do this just now. Try again in a moment.'],
      [403, { error: 'insufficient_scope' }, 'This sign-in does not include that. Use the Unidy app for it.'],
      [422, { message: 'Not\u001b[31m like that.' }, 'Not [31m like that.'],
      [422, {}, 'Unidy did not take that as it is. Check what you typed and try again.'],
    ] as const) {
      w.api.fails = { status, body };
      const { exit, err } = await w.unidy(['documents', 'list']);
      expect(exit).toBe(EXIT_FAILED);
      expect(err, String(status)).toEqual([message]);
    }
  });

  it('needs a sign-in', async () => {
    const w = world();
    expect((await w.unidy(['documents', 'list'])).err).toEqual(['Sign in first with `unidy login`.']);
  });
});

describe('a change: asked in the terminal, then approved in Unidy\'s words (A3a, A3b)', () => {
  const share = ['share', 'document', 'lease', '--with', 'joseph@example.com'];
  const statement = 'Share “Lease 2026” with Joseph García (joseph@example.com)?';

  it('asks with Unidy\'s own words, then the computer shows them and its approval key signs', async () => {
    const w = await signedIn();
    const { exit, out, err } = await w.unidy(share, { answers: ['y'] });
    expect(err).toEqual([`${statement} [y/N] `]);
    expect(out).toEqual(['Shared Lease 2026 with Joseph García.']);
    expect(exit).toBe(EXIT_OK);
    expect(w.mac.shown).toEqual([statement]);
    expect(w.core.committed.map((c) => c.change)).toEqual([{ action: 'share', documentId: 'd1', recipient: 'joseph@example.com' }]);
  });

  it('skips only the terminal\'s question with --yes: the computer still asks', async () => {
    const w = await signedIn();
    const { exit, err } = await w.unidy([...share, '--yes', '--message', 'Here it is']);
    expect(exit).toBe(EXIT_OK);
    expect(err).toEqual([]);
    expect(w.mac.shown).toEqual([statement]);
    expect(w.core.committed[0]?.change).toMatchObject({ message: 'Here it is' });

    const declined = await signedIn();
    declined.mac.declining = true;
    const no = await declined.unidy([...share, '--yes']);
    expect(no.exit).toBe(EXIT_FAILED);
    expect(no.err).toEqual(['It was not approved, so nothing changed.']);
    expect(declined.core.committed).toEqual([]);
  });

  it('changes nothing on any answer but yes, and shows no dialog', async () => {
    for (const answer of ['', 'n', 'no', 'maybe']) {
      const w = await signedIn();
      const { exit, err } = await w.unidy(share, { answers: [answer] });
      expect(exit).toBe(EXIT_FAILED);
      expect(err.slice(1), answer).toEqual(['Nothing changed.']);
      expect(w.mac.shown).toEqual([]);
      expect(w.core.committed).toEqual([]);
    }
    const yes = await signedIn();
    expect((await yes.unidy(share, { answers: ['YES'] })).exit).toBe(EXIT_OK);
  });

  it('asks a script for --yes, having changed nothing', async () => {
    const w = await signedIn();
    const { exit, err } = await w.unidy(share);
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual(['This makes a change, so unidy asks first. Run it in a terminal to answer, or add --yes; your computer or the Unidy app then asks you to approve it.']);
    expect(w.mac.shown).toEqual([]);
    expect(w.core.committed).toEqual([]);
  });

  it('asks nothing when the words are not Unidy\'s', async () => {
    const w = await signedIn();
    const prepare = w.core.prepare.bind(w.core);
    w.core.prepare = async (change) => ({ ...(await prepare(change)), statement: 'Confirm it is you' });
    const { exit, err } = await w.unidy([...share, '--yes']);
    expect(exit).toBe(EXIT_FAILED);
    expect(err[0]).toContain('did not carry its signature');
    expect(w.mac.shown).toEqual([]);
    expect(w.core.committed).toEqual([]);
  });

  it('cannot change anything without the approval key Unidy knows', async () => {
    const w = await signedIn();
    w.mac.approvalKeys.clear();
    const gone = await w.unidy([...share, '--yes']);
    expect(gone.err).toEqual(["This computer's approval key is not here. Sign in again with `unidy login`, then run the command again."]);
    // A key made behind Unidy's back signs, and Unidy refuses it.
    const helper = w.mac.open();
    await helper.call('approval.create', { name: 'approval' }, undefined);
    const forged = await w.unidy([...share, '--yes']);
    expect(forged.exit).toBe(EXIT_FAILED);
    expect(w.mac.shown).toEqual([statement]);
    expect(w.core.committed).toEqual([]);
  });

  it('points out someone never shared with before, and says what Unidy says of an address it does not know', async () => {
    const w = await signedIn();
    await w.unidy(['share', 'document', 'd1', '--with', 'eva@example.com', '--yes']);
    expect(w.mac.shown).toEqual(['Share “Lease 2026” with eva@example.com, someone you have not shared with before?']);
    const odd = await w.unidy(['share', 'document', 'd1', '--with', 'Not An Address', '--yes']);
    expect(odd.err).toEqual(['“Not An Address” is not an email address.']);
    const missing = await w.unidy(['share', 'document', 'd1']);
    expect(missing.exit).toBe(EXIT_USAGE);
    expect(missing.err).toEqual(['`unidy share document` needs --with: Who receives it: their email address.']);
  });

  it('is approved in the Unidy app where the computer cannot show Unidy\'s words', async () => {
    const w = await signedIn(LINUX);
    w.api.phone = 'wait';
    w.meanwhile.push(() => undefined, () => (w.api.phone = 'approve'));
    const { exit, out } = await w.unidy([...share, '--yes']);
    expect(exit).toBe(EXIT_OK);
    expect(out).toEqual([statement, 'Open the Unidy app to approve it: it is waiting for you there.', 'Shared Lease 2026 with Joseph García.']);
    // Asked at the pace Unidy sets, until the person answered in the app.
    expect(w.waits.slice(-2)).toEqual([3000, 3000]);
    expect(w.core.committed).toHaveLength(1);

    const denied = await signedIn(LINUX);
    denied.api.phone = 'deny';
    expect((await denied.unidy([...share, '--yes'])).err).toEqual(['It was not approved, so nothing changed.']);
    const never = await signedIn(LINUX);
    never.api.phone = 'wait';
    expect((await never.unidy([...share, '--yes'])).err).toEqual(['It was not approved, so nothing changed.']);
    expect(denied.core.committed).toEqual([]);
    expect(never.core.committed).toEqual([]);
  });

  it('asks in the language of the person', async () => {
    const w = await signedIn(MAC, 'es-ES');
    const { err, out, exit } = await w.unidy(share, { answers: ['s'], locale: 'es-ES' });
    expect(err).toEqual([`${statement} [s/N] `]);
    expect(out).toEqual(['Has compartido Lease 2026 con Joseph García.']);
    expect(exit).toBe(EXIT_OK);
  });
});

describe('the changes', () => {
  it('ends a share', async () => {
    const w = await signedIn();
    const { out } = await w.unidy(['share', 'end', 'joseph', '--yes']);
    expect(out).toEqual(['The copy of Lease 2026 shared with Joseph García no longer opens.']);
    expect(w.core.committed.map((c) => c.change)).toEqual([{ action: 'share.end', shareId: 's7' }]);
  });

  it('says which of a contact\'s values are kept as written', async () => {
    const w = await signedIn();
    w.core.moreContacts = [
      { id: 'c3', name: 'Voicemail', phones: [{ value: '*123#', label: 'mobile', asWritten: true }, { value: '+34 655 555 555' }], emails: [{ value: 'front desk', asWritten: true }] },
    ];
    expect((await w.unidy(['contacts', 'list', 'voicemail'])).out[1]).toBe('Voicemail  *123# (mobile, as written), +34 655 555 555  front desk (as written)  c3');
    const json = JSON.parse((await w.unidy(['contacts', 'list', 'voicemail', '--json'])).out.join('\n'));
    expect(json.contacts).toEqual([
      { id: 'c3', name: 'Voicemail', phones: [{ value: '*123#', label: 'mobile', as_written: true }, { value: '+34 655 555 555' }], emails: [{ value: 'front desk', as_written: true }] },
    ]);
  });

  it('adds a contact, and updates one sending only what is given', async () => {
    const w = await signedIn();
    const added = await w.unidy(['contacts', 'add', '--first-name', 'Eva', '--last-name', 'Mas', '--company', 'Mas & Co', '--phone', 'work:+34 633 333 333', '--phone', '+34 644 444 444', '--email', 'home:eva@example.com', '--yes']);
    expect(added.out).toEqual(['Eva Mas is in your contacts.']);
    expect(w.mac.shown).toEqual(['Add Eva Mas to your contacts with +34 633 333 333, +34 644 444 444, eva@example.com?']);
    await w.unidy(['contacts', 'add', '--company', 'Hotel Sol', '--yes']);
    const updated = await w.unidy(['contacts', 'update', 'joseph', '--last-name', 'García Ruiz', '--yes']);
    expect(updated.out).toEqual(['García Ruiz is up to date.']);
    await w.unidy(['contacts', 'update', 'joseph', '--phone', '+34 655 555 555', '--yes']);
    expect(w.core.committed.map((c) => c.change)).toEqual([
      {
        action: 'contact.add',
        firstName: 'Eva',
        lastName: 'Mas',
        company: 'Mas & Co',
        phones: [{ value: '+34 633 333 333', label: 'work' }, { value: '+34 644 444 444' }],
        emails: [{ value: 'eva@example.com', label: 'home' }],
      },
      { action: 'contact.add', company: 'Hotel Sol' },
      { action: 'contact.update', contactId: 'c1', lastName: 'García Ruiz' },
      { action: 'contact.update', contactId: 'c1', phones: [{ value: '+34 655 555 555' }] },
    ]);
    const nameless = await w.unidy(['contacts', 'add', '--phone', '+34 633 333 333', '--yes']);
    expect(nameless.exit).toBe(EXIT_USAGE);
    expect(nameless.err).toEqual(['Give the contact a name with --first-name, --last-name or --company.']);
    const nothing = await w.unidy(['contacts', 'update', 'joseph', '--yes']);
    expect(nothing.exit).toBe(EXIT_USAGE);
    expect(nothing.err).toEqual(['Say what to change with --first-name, --last-name, --company, --phone or --email.']);
    const label = await w.unidy(['contacts', 'update', 'joseph', '--phone', 'boat:+34 655 555 555', '--yes']);
    expect(label.exit).toBe(EXIT_FAILED);
    expect(label.err).toEqual(['Unidy does not take “phones.label” as it is.']);
  });

  it('updates the details', async () => {
    const w = await signedIn();
    const { out, exit } = await w.unidy(['details', 'update', '--last-name', 'Pérez Soler', '--add-phone', 'work:+34 655 555 555', '--add-email', 'personal:ana@home.example', '--yes']);
    expect(exit).toBe(EXIT_OK);
    expect(out[0]).toBe('Your details are up to date.');
    expect(w.mac.shown).toEqual(['Change your details: name Pérez Soler, add +34 655 555 555?']);
    expect(w.core.committed[0]?.change).toEqual({
      action: 'details.update',
      name: { last: 'Pérez Soler' },
      add: { phones: [{ value: '+34 655 555 555', label: 'work' }], emails: [{ value: 'ana@home.example', label: 'personal' }], addresses: [] },
      remove: { phones: [], emails: [], addresses: [] },
    });
    expect((await w.unidy(['details', 'update', '--yes'])).exit).toBe(EXIT_USAGE);
  });

  it('adds an address in its parts, and removes one by its text or its id', async () => {
    const w = await signedIn();
    const argv = ['details', 'update', '--add-address', 'Calle Sol 3', '--add-address', '2º B', '--city', 'Madrid', '--postal-code', '28001', '--country', 'es', '--remove-address', 'mayor', '--yes'];
    expect((await w.unidy(argv)).exit).toBe(EXIT_OK);
    expect(w.core.committed[0]?.change).toMatchObject({
      add: { addresses: [{ lines: ['Calle Sol 3', '2º B'], city: 'Madrid', postalCode: '28001', country: 'ES' }] },
      remove: { addresses: ['a1'] },
    });
    expect((await w.unidy(['details', 'update', '--remove-address', 'a1', '--yes'])).exit).toBe(EXIT_OK);
    const unknown = await w.unidy(['details', 'update', '--remove-address', 'Gran Vía', '--yes']);
    expect(unknown.err).toEqual(['None of your addresses is Gran Vía. See them with `unidy details show`.']);
    for (const half of [['--add-address', 'Calle Sol 3', '--city', 'Madrid'], ['--city', 'Madrid']]) {
      const { exit, err } = await w.unidy(['details', 'update', ...half, '--yes']);
      expect(exit).toBe(EXIT_USAGE);
      expect(err).toEqual(['An address needs --add-address, --city and --country.']);
    }
  });

  it('adds a file, sent only once approved and only as approved', async () => {
    const w = await signedIn();
    writeFileSync(join(w.cwd, 'lease 2027.pdf'), '%PDF-1.7 lease');
    const { out, exit } = await w.unidy(['documents', 'add', 'lease 2027.pdf', '--kind', 'lease'], { answers: ['y'] });
    expect(exit).toBe(EXIT_OK);
    expect(out).toEqual(['lease 2027 is in your documents.']);
    expect(w.mac.shown).toEqual(['Add the file “lease 2027.pdf” to your documents as “lease 2027” (14 bytes)?']);
    // The approval first, then the file Unidy asks for.
    expect(w.api.calls.filter((c) => c.includes('/changes/'))).toEqual(['POST /changes/p1/commit', 'PUT /changes/p1/file']);
    expect(w.core.committed[0]).toEqual({
      change: { action: 'document.add', fileName: 'lease 2027.pdf', name: 'lease 2027', kind: 'lease', mimeType: 'application/pdf', sha256: createHash('sha256').update('%PDF-1.7 lease').digest('hex'), size: 14 },
      file: Buffer.from('%PDF-1.7 lease'),
    });

    const declined = await signedIn();
    writeFileSync(join(declined.cwd, 'a.pdf'), 'x');
    await declined.unidy(['documents', 'add', 'a.pdf', '--name', 'A'], { answers: ['n'] });
    expect(declined.api.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    const no = await signedIn();
    no.mac.declining = true;
    writeFileSync(join(no.cwd, 'a.pdf'), 'x');
    expect((await no.unidy(['documents', 'add', 'a.pdf', '--yes'])).exit).toBe(EXIT_FAILED);
    expect(no.api.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
  });

  it('sends a file only once the person approved it in the Unidy app (H6-1)', async () => {
    for (const phone of ['deny', 'wait'] as const) {
      const w = await signedIn(LINUX);
      w.api.phone = phone;
      writeFileSync(join(w.cwd, 'lease.pdf'), '%PDF-1.7 lease');
      const { exit, err } = await w.unidy(['documents', 'add', 'lease.pdf', '--yes']);
      expect(exit, phone).toBe(EXIT_FAILED);
      expect(err).toEqual(['It was not approved, so nothing changed.']);
      expect(w.api.calls.filter((c) => c.startsWith('PUT')), phone).toEqual([]);
      expect(w.core.committed).toEqual([]);
    }
    const w = await signedIn(LINUX);
    w.api.phone = 'wait';
    w.meanwhile.push(() => undefined, () => (w.api.phone = 'approve'));
    writeFileSync(join(w.cwd, 'lease.pdf'), '%PDF-1.7 lease');
    const { exit, out } = await w.unidy(['documents', 'add', 'lease.pdf', '--yes']);
    expect(exit).toBe(EXIT_OK);
    expect(out.slice(0, 2)).toEqual(['Add the file “lease.pdf” to your documents as “lease” (14 bytes)?', 'Open the Unidy app to approve it: it is waiting for you there.']);
    expect(w.api.calls.filter((c) => c.includes('/changes/'))).toEqual(['POST /changes/p1/commit', 'GET /changes/p1', 'GET /changes/p1', 'PUT /changes/p1/file']);
    expect(w.core.committed[0]?.file).toEqual(Buffer.from('%PDF-1.7 lease'));
  });

  it('shows the real file when the path is a link (H6-2)', async () => {
    const w = await signedIn();
    const dir = realpathSync(w.cwd);
    writeFileSync(join(dir, 'id_ed25519'), 'private key');
    symlinkSync(join(dir, 'id_ed25519'), join(dir, 'lease.pdf'));
    await w.unidy(['documents', 'add', 'lease.pdf', '--name', 'Lease 2026', '--yes']);
    expect(w.mac.shown).toEqual(['Add the file “id_ed25519” to your documents as “Lease 2026” (11 bytes)?']);
  });

  it('says so when there is no file to add, or it is larger than a document can be', async () => {
    const w = await signedIn();
    w.core.documentBytes = 2 * 1024 * 1024;
    writeFileSync(join(w.cwd, 'big.pdf'), Buffer.alloc(2 * 1024 * 1024 + 1));
    for (const file of ['missing.pdf', 'big.pdf', '.']) {
      const { exit, err } = await w.unidy(['documents', 'add', file, '--yes']);
      expect(exit).toBe(EXIT_FAILED);
      expect(err[0], file).toMatch(/^unidy found no file to add at .*\. A document is one file of up to 2 MB\.$/);
    }
    expect(w.core.committed).toEqual([]);
    expect(existsSync(join(w.cwd, 'big.pdf'))).toBe(true);
  });
});

// An agent speaking to `unidy mcp` as started on this computer.
function agent(w: ReturnType<typeof world>) {
  const stdin = new PassThrough();
  const running = w.unidy(['mcp'], { stdin });
  let next = 1;
  return {
    async call(name: string, args: unknown = {}) {
      const id = next++;
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`);
      return id;
    },
    async end() {
      stdin.end();
      const { out, err, exit } = await running;
      const answers = out.map((line) => JSON.parse(line) as { id: number; result: { content: { text: string }[]; isError?: boolean } });
      return { exit, err, answers, text: (id: number) => answers.find((a) => a.id === id)?.result.content[0]?.text ?? '', failed: (id: number) => answers.find((a) => a.id === id)?.result.isError === true };
    },
  };
}

describe('unidy mcp, on the agents\' own sign-in (A1, A3)', () => {
  it('serves the tools from Unidy, restricted to its own names before anything else', async () => {
    const w = world();
    await w.signIn();
    await w.signIn(['mcp', 'login']);
    const before = w.mac.asked.length;
    const a = agent(w);
    const read = await a.call('read_details');
    const shared = await a.call('share_document', { document_id: 'd1', recipient: 'joseph@example.com' });
    const done = await a.end();
    expect(done.exit).toBe(EXIT_OK);
    expect(done.err).toEqual([]);
    expect(JSON.parse(done.text(read))).toMatchObject({ data: { name: 'Ana Pérez' } });
    expect(JSON.parse(done.text(shared))).toEqual({ data: { share: { id: 's1', document: 'Lease 2026', recipient: 'Joseph García' } } });
    expect(w.mac.shown).toEqual(['Share “Lease 2026” with Joseph García (joseph@example.com)?']);
    const asked = w.mac.asked.slice(before);
    expect(asked.slice(0, 2)).toEqual(['hello', 'restrict']);
    expect([...new Set(asked)].sort()).toEqual(['approve', 'hello', 'item.get', 'key.sign', 'restrict']);
    expect(w.api.calls).toContain('GET /details');
  });

  it('asks Unidy for a sign-in that includes no more than its tools need', async () => {
    const w = world();
    await w.signIn(['mcp', 'login']);
    const scopes = w.id.flows[0]?.scope.split(' ') ?? [];
    for (const never of ['details.write', 'shares.read', 'shares.end']) expect(scopes).not.toContain(never);
  });

  it('tells the agent to ask the person to sign in, and never signs in itself', async () => {
    const w = world();
    await w.signIn();
    const a = agent(w);
    const read = await a.call('list_documents');
    const done = await a.end();
    expect(done.failed(read)).toBe(true);
    expect(done.text(read)).toBe('The AI agents on this computer are not signed in to Unidy. Ask the person to run `unidy mcp login` in their own terminal, then try again.');
    expect(w.api.calls).toEqual([]);
  });

  it('adds a file within what Unidy takes, and says what Unidy refuses', async () => {
    const w = world();
    await w.signIn(['mcp', 'login']);
    writeFileSync(join(w.cwd, 'lease.pdf'), '%PDF-1.7 lease');
    w.core.more = [{ id: 'd3', name: 'Will', kind: 'will' }];
    const a = agent(w);
    const added = await a.call('add_document', { path: join(w.cwd, 'lease.pdf'), name: 'Lease 2027' });
    const pin = await a.call('read_document', { document_id: 'd3' });
    const done = await a.end();
    expect(JSON.parse(done.text(added))).toEqual({ data: { document: { id: 'd9', name: 'Lease 2027', kind: 'other' } } });
    expect(done.text(pin)).toBe('This document opens only with its PIN, in the Unidy app. Ask the person to open it there.');
    expect(w.core.committed[0]?.file).toEqual(Buffer.from('%PDF-1.7 lease'));
  });

  it('is approved in the Unidy app on a computer without its own dialog', async () => {
    const w = world(LINUX);
    await w.signIn(['mcp', 'login'], { answers: ['yes'] });
    const a = agent(w);
    const saved = await a.call('save_contact', { first_name: 'Eva' });
    const done = await a.end();
    expect(done.failed(saved)).toBe(false);
    expect(w.core.committed.map((c) => c.change)).toEqual([{ action: 'contact.add', firstName: 'Eva' }]);
  });
});
