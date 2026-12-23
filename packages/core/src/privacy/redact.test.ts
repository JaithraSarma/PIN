import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { cpuTime } from '../../testing/cpu-time.ts'
import { redact } from './index.ts'

// Built from parts so that secret scanners do not flag this file.
const random = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
const pem = (kind: string) => `-----BEGIN ${kind}-----\nMIIBVgIBADANBg\n-----END ${kind}-----`

describe('redact removes', () => {
  it.each([
    ['mail bob.o'.concat("'neil+x@mail.example.co.uk now"), 'mail [email] now'],
    ['jürgen@exämple.de', '[email]'],

    ['call +1 (555) 123-4567 today', 'call [phone] today'],
    ['+44 20 7946 0958', '[phone]'],
    ['+1 555 123 4567 2024 12', '[phone] 12'],
    ['+33 6 12 34 56 78.', '[phone].'],
    ['+4915123456789', '[phone]'],
    ['0049 30 1234567', '[phone]'],
    ['(555) 123-4567', '[phone]'],
    ['555-123-4567', '[phone]'],
    ['1-800-555-0199', '[phone]'],
    ['06 12 34 56 78', '[phone]'],
    ['020 7946 0958', '[phone]'],
    ['07700 900123', '[phone]'],
    ['(02) 9374 4000', '[phone]'],
    ['98765 43210', '[phone]'],
    ['Phone: 5551234567', 'Phone: [phone]'],
    ['Tel. 7946 0958', 'Tel. [phone]'],
    ['mobile 9876543210', 'mobile [phone]'],
    ['Call us at 5551234567', 'Call us at [phone]'],

    ['card 4111 1111 1111 1111 exp 12/27', 'card [card] exp 12/27'],
    ['4111111111111111', '[card]'],
    ['4111-1111-1111-1111 123', '[card] 123'],
    ['3782 822463 10005', '[card]'],
    ['4000 4111 1111 1111 1111', '4000 [card]'],
    ['4000 0000 0000 0000 006', '[card]'],

    ['DE89 3704 0044 0532 0130 00', '[iban]'],
    ['GB29NWBK60161331926819', '[iban]'],
    ['BE68 5390 0754 7034 NEXT', '[iban] NEXT'],

    [`eyJ${random}.eyJ${random}.${random}`, '[secret]'],
    [`${pem('RSA PRIVATE KEY')} after`, '[secret] after'],
    ['-----BEGIN PRIVATE KEY-----\nMIIBVg cut off', '[secret]'],

    [`use sk-${random}`, 'use [secret]'],
    [`gsk_${random}`, '[secret]'],
    [`ghp_${random}`, '[secret]'],
    [`xoxb-${random}`, '[secret]'],
    [`${'AKIA'}IOSFODNN7EXAMPLE`, '[secret]'],
    [`AIza${random}`, '[secret]'],
    [`curl -H Bearer ${random}`, 'curl -H Bearer [secret]'],

    ['password: hunter2 ok', 'password: [secret] ok'],
    ['Password:\nhunter2', 'Password:\n[secret]'],
    ['your password is hunter2', 'your password is [secret]'],
    ['{"client_secret":"a b c","x":1}', '{"client_secret":[secret],"x":1}'],
    ["DB_PASSWORD='p w'", 'DB_PASSWORD=[secret]'],
    ['accessToken=abc; path=/', 'accessToken=[secret]; path=/'],
    ['Authorization: Basic dXNlcjpwdw==', 'Authorization: [secret]'],
    ["'password' => 'hunter2'", "'password' => [secret]"],
    ['password := "hunter2"', 'password := [secret]'],
    ['password == "hunter2"', 'password == [secret]'],
    ['password !== "hunter2"', 'password !== [secret]'],
    ['password ||= "hunter2"', 'password ||= [secret]'],
    ['password <- "hunter2"', 'password <- [secret]'],
    ['password: str = "hunter2"', 'password: [secret]'],
    ['password: str | None = "hunter2"', 'password: [secret]'],
    ['password: &str = "hunter2";', 'password: [secret];'],
    ['password: string="hunter2"', 'password: [secret]'],
    ['var password string = "hunter2"', 'var password string = [secret]'],
    ['password: dGVzdA==', 'password: [secret]'],
    ['<password>hunter2</password>', '<password>[secret]'],
    ['login("bob", password="hunter2")', 'login("bob", password=[secret])'],
    ['setPassword("hunter 2")', 'setPassword([secret])'],
    ['mysql --password hunter2 db', 'mysql --password [secret] db'],
    ['"password", "hunter 2"', '"password", [secret]'],
    [String.raw`{\"password\": \"hunter 2\"}`, String.raw`{\"password\": [secret]}`],
    ['password = """hunter 2"""', 'password = [secret]'],
    [String.raw`password = "hun\"ter2"`, 'password = [secret]'],
    ['password = `hunter 2`', 'password = [secret]'],
    ['password: “hunter 2”', 'password: [secret]'],
    ['password = "hunter2', 'password = [secret]'],
    ['password=hun,ter;2 next', 'password=[secret] next'],
    ['password: hunter2, user', 'password: [secret], user'],
    ['Verification code: 839201', 'Verification code: [secret]'],
    ['Recovery phrase: apple tree river\nnext', 'Recovery phrase: [secret]\nnext'],

    ['see https://a.com/reset?token=1#x now', 'see https://a.com/reset now'],
    ['see https://a.com/?q=shoes', 'see https://a.com/'],
    ['postgres://me:pw@db.example.com/app', 'postgres://db.example.com/app'],
    ['postgres://admin:S3cr#tPass@db.example.com/x', 'postgres://db.example.com/x'],
    ['postgres://admin:S3/cr?t@db.example.com/x', 'postgres://db.example.com/x'],
    ['postgres://admin:123#t@db.example.com/x', 'postgres://db.example.com/x'],
    ['https://token@example.com/x', 'https://example.com/x'],
    ['https://a.com:8080/x?e=b@c.com', 'https://a.com:8080/x'],
    ['https://a.com?e=b@c.com', 'https://a.com'],
    ['https://a.com/@bob', 'https://a.com/@bob'],
    ['go to www.a.com/reset?t=1 now', 'go to www.a.com/reset now'],
    ['a.com?t=1', 'a.com'],
    ["https://a.com/levi's?q=1", "https://a.com/levi's"],
    ['4567https://a.com/?t=1', '4567https://a.com/'],
  ])('%s', (text, expected) => {
    expect(redact(text)).toBe(expected)
  })
})

describe('redact keeps', () => {
  it.each([
    'EUR 1,299.00, was $1 499.99, now ₹1,24,999',
    '$200 300 4000',
    'In 2019 2020 2021 2022 sales rose',
    'from 1999-2024, on 2026-12-23 and 01/02/2024 12:30',
    'ISBN 978-0-306-40615-7, 9780306406157, 0-306-40615-2, 0306406152',
    'ISBN 978-316-1484-10-0',
    'arXiv:2101.00001v2 and https://arxiv.org/abs/2101.00001',
    'order 4111111111111112',
    'mobile 128 256 512, offsets +10 20 30, at 2026-12-23 10:30:00',
    'doi 10.1038/s41586-020-2649-2',
    'Session: Tuesday 3pm',
    'react@19.3.1',
    'growth of +12.5 2024-2025',
    'AB12 3456 7890 1234',
    'The secretary: Jane. A tokenizer: fast. The password is required.',
    'Is it Node.js? Yes. C# and #1',
    'https://example.com/a/b',
    'Settings > Password > Reset it here',
    'www.example.com/a and example.com',
    'eyJhbGciOiJ without a dot',
    '',
  ])('%s', (text) => {
    expect(redact(text)).toBe(text)
  })
})

it('gives the same result when applied twice', async () => {
  const piece = fc.oneof(
    fc.lorem(),
    // Quotes would pair up with a quote further on, and another one once that is gone.
    fc.webUrl({ withQueryParameters: true }).filter((url) => !/['`]/.test(url)),
    fc.emailAddress().filter((email) => !/['`]/.test(email)),
    fc.constantFrom('password:', '+1 555 123 4567', '4111 1111 1111 1111', 'token=abc'),
  )
  await fc.assert(
    fc.property(fc.array(piece), (pieces) => {
      const once = redact(pieces.join(' '))
      expect(redact(once)).toBe(once)
    }),
  )
})

it('never lets an email address or the query of a URL through', async () => {
  await fc.assert(
    fc.property(fc.lorem(), fc.uuid(), (words, id) => {
      const safe = redact(`${words} ${id}@example.com ${words} https://example.com/a?q=${id}`)
      expect(safe).not.toContain(id)
    }),
  )
})

it.each([
  'a.',
  'a-',
  '1 ',
  '4 ',
  'A',
  '-----BEGIN A-----',
  'token',
  '0',
  'AB12 ',
  '"',
  'a@',
  'eyJ-',
  'a.co/(',
  '+1234567890123456789012345678901234567 ',
])('stays fast on long runs of %j', (piece) => {
  const text = piece.repeat(200_000 / piece.length)
  expect(cpuTime(() => redact(text))).toBeLessThan(2_000)
})
