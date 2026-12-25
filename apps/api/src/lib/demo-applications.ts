import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ApplicationForm } from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { wasDeleted } from './remove-application.js';
import { fileExists } from './files.js';
import { type Ek1Data, ek1Pdf, scanPdf } from './sample-docs.js';
import { rowFromForm, studentEk3Template } from '../mail/ek3.js';

/**
 * Sahte, komisyonca onaylanmış örnek başvurular: staj bürosu gönderim ekranını
 * denemek için. Kişiler, işletmeler, kimlik/vergi/IBAN numaraları uydurmadır
 * (yalnızca sağlama algoritmalarını geçecek şekilde üretilmiştir).
 */

/** Sağlama hanelerini hesaplayarak geçerli biçimde sahte T.C. kimlik no üretir. */
export function fakeTckn(first9: string): string {
  const d = first9.split('').map(Number);
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = (d.reduce((a, b) => a + b, 0) + d10) % 10;
  return `${first9}${d10}${d11}`;
}

/** TR IBAN için mod-97 kontrol hanelerini hesaplar (banka kodu + hesap uydurma). */
export function fakeIban(bban22: string): string {
  const rearranged = `${bban22}2927` + '00'; // "TR" = 29 27
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  return `TR${String(98 - rem).padStart(2, '0')}${bban22}`;
}

/** pdftotext ile okunabilen, tek sayfalık basit PDF (yalnız ASCII). */
export function simplePdf(lines: string[]): Buffer {
  const content = ['BT', '/F1 11 Tf', '50 780 Td', '16 TL', ...lines.map((l) => `(${l.replace(/[()\\]/g, '')}) '`), 'ET'].join('\n');
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${Buffer.byteLength(content)}>>stream\n${content}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj${o}endobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

interface Demo {
  email: string;
  /** Eski sürümde kullanılan başlangıç tarihleri: yeniden çalıştırınca aynı örnek ikinci kez eklenmesin. */
  legacyStartDates?: string[];
  form: ApplicationForm;
  company: {
    address: string;
    staff: number;
    phone: string;
    email: string;
    activity: string;
    engineers: string;
    vkn: string;
    taxOffice: string;
    bank: string;
    iban: string;
  };
  employer: { name: string; title: string; email: string; phone: string };
  previousDays?: string;
}

const DEMOS: Demo[] = [
  {
    email: 'zeynep.demir@ogr.balikesir.edu.tr',
    form: {
      fullName: 'Zeynep Demir',
      birthDate: '2004-02-19',
      nationalId: fakeTckn('284519736'),
      studentNo: '202213709003',
      phone: '0533 418 27 90',
      email: 'zeynep.demir@ogr.balikesir.edu.tr',
      internshipNo: 'I',
      internshipType: 'yaz',
      isPaid: false,
      saturdayIncluded: false,
      startDate: '2027-07-05',
      endDate: '2027-08-02',
      declaredDays: 20,
      companyName: 'Kuzey Ege Yazılım Teknolojileri A.Ş.',
      isPublicInstitution: false,
      isAbroad: false,
    },
    company: {
      address: 'Teknopark Balıkesir, Altıeylül / Balıkesir',
      staff: 37,
      phone: '0266 555 01 23',
      email: 'ik@kuzeyege-ornek.invalid',
      activity: 'Kurumsal Yazılım Geliştirme',
      engineers: '12 (Bilgisayar Mühendisi)',
      vkn: '5730291846',
      taxOffice: 'Kurtdereli V.D.',
      bank: 'Örnek Katılım Bankası',
      iban: fakeIban('0012300001234567890101'),
    },
    employer: {
      name: 'Hakan Aydemir',
      title: 'Yazılım Geliştirme Müdürü',
      email: 'hakan.aydemir@kuzeyege-ornek.invalid',
      phone: '0266 555 01 24',
    },
  },
  {
    email: 'can.ozturk@ogr.balikesir.edu.tr',
    form: {
      fullName: 'Can Öztürk',
      birthDate: '2003-11-02',
      nationalId: fakeTckn('391046258'),
      studentNo: '202213709004',
      phone: '0542 377 61 05',
      email: 'can.ozturk@ogr.balikesir.edu.tr',
      internshipNo: 'II',
      internshipType: 'yaz',
      isPaid: true,
      saturdayIncluded: true,
      startDate: '2027-07-12',
      endDate: '2027-08-04',
      declaredDays: 20,
      companyName: 'Marmara Bulut Bilişim Ltd. Şti.',
      isPublicInstitution: false,
      isAbroad: false,
    },
    company: {
      address: 'Nilüfer OSB, 3. Cadde No: 14, Nilüfer / Bursa',
      staff: 112,
      phone: '0224 555 44 10',
      email: 'staj@marmarabulut-ornek.invalid',
      activity: 'Bulut Altyapı ve Sistem Entegrasyonu',
      engineers: '28 (Bilgisayar ve Yazılım Mühendisi)',
      vkn: '6120458937',
      taxOffice: 'Nilüfer V.D.',
      bank: 'Örnek Ticaret Bankası',
      iban: fakeIban('0006400000987654321002'),
    },
    employer: {
      name: 'Deniz Aksoy',
      title: 'Teknik Operasyon Direktörü',
      email: 'deniz.aksoy@marmarabulut-ornek.invalid',
      phone: '0224 555 44 11',
    },
    previousDays: 'Staj-I: 20 iş günü (Yaz)',
  },
  {
    email: 'elif.sahin@ogr.balikesir.edu.tr',
    legacyStartDates: ['2027-03-04'],
    form: {
      fullName: 'Elif Şahin',
      birthDate: '2005-06-28',
      nationalId: fakeTckn('517203984'),
      studentNo: '202313709005',
      phone: '0505 290 84 33',
      email: 'elif.sahin@ogr.balikesir.edu.tr',
      internshipNo: 'I',
      internshipType: 'donem_ici',
      isPaid: false,
      saturdayIncluded: false,
      // Dönem içinde haftada en az 3 gün ve sınav haftalarının dışında (bahar ara sınavı 05–13.04.2027)
      selectedWeekdays: [3, 4, 5],
      startDate: '2027-04-14',
      endDate: '2027-06-02',
      declaredDays: 20,
      companyName: 'Balıkesir Akıllı Şehir Çözümleri A.Ş.',
      isPublicInstitution: false,
      isAbroad: false,
    },
    company: {
      address: 'Paşaalanı Mah. Cumhuriyet Cad. No: 8, Karesi / Balıkesir',
      staff: 24,
      phone: '0266 555 77 81',
      email: 'info@akillisehir-ornek.invalid',
      activity: 'Akıllı Şehir ve IoT Yazılımları',
      engineers: '8 (Bilgisayar Mühendisi)',
      vkn: '1460827359',
      taxOffice: 'Karesi V.D.',
      bank: 'Örnek Kalkınma Bankası',
      iban: fakeIban('0001000002468013579003'),
    },
    employer: {
      name: 'Selin Karaca',
      title: 'Ar-Ge Birim Yöneticisi',
      email: 'selin.karaca@akillisehir-ornek.invalid',
      phone: '0266 555 77 82',
    },
  },
];

/** Bir örnek başvurunun EK-1/EK-1A PDF'i (taranmış görünümde) ve EK-3 xlsx'i. */
async function demoFiles(d: Demo, department: string) {
  const f = d.form;
  const ek1Kind = f.internshipType === 'yaz' ? 'ek1' : 'ek1a';
  const ek1Data: Ek1Data = {
    kind: ek1Kind,
    form: f,
    company: d.company,
    employer: d.employer,
    previousDays: d.previousDays,
  };
  const scanned = await scanPdf(await ek1Pdf(ek1Data, { handwritten: true }));
  const ek1 = scanned ?? (await ek1Pdf(ek1Data));
  const row = rowFromForm(f, department);
  row[14] = d.company.address;
  row[15] = d.company.staff;
  row[16] = d.company.phone;
  row[17] = d.company.vkn;
  row[18] = d.company.taxOffice;
  row[19] = d.company.bank;
  row[20] = d.company.iban;
  const ek3 = await studentEk3Template(row);
  return { ek1Kind, ek1, ek3 } as const;
}

/**
 * Daha önce eklenmiş örnek başvurunun diskte bulunmayan ya da eski sürüm EK-1 belgelerini
 * yeniden yazar. Yalnız seed'in eklediği ("örnek veri" notlu) başvurulara dokunur.
 */
async function repairDemoFiles(sql: Sql, storageDir: string, applicationId: string, d: Demo, department: string): Promise<number> {
  const [demo] = await sql`SELECT 1 FROM application_events WHERE application_id = ${applicationId} AND type = 'olusturuldu' AND note = 'örnek veri'`;
  if (!demo) return 0;
  const docs = await sql<{ kind: string; storagePath: string }[]>`
    SELECT kind, storage_path AS "storagePath" FROM application_documents WHERE application_id = ${applicationId}`;
  const toFix = [];
  for (const doc of docs) {
    const missing = !(await fileExists(doc.storagePath));
    const outdatedEk1 = (doc.kind === 'ek1' || doc.kind === 'ek1a') && !doc.storagePath.endsWith('-v2.pdf');
    if (missing || outdatedEk1) toFix.push(doc);
  }
  if (!toFix.length) return 0;
  const files = await demoFiles(d, department);
  const dir = path.resolve(storageDir, 'applications', applicationId);
  await mkdir(dir, { recursive: true });
  let fixed = 0;
  for (const doc of toFix) {
    const content = doc.kind === 'ek3' ? files.ek3 : doc.kind === files.ek1Kind ? files.ek1 : null;
    if (!content) continue;
    const file = path.join(dir, doc.kind === 'ek3' ? 'ek3-demo.xlsx' : `${files.ek1Kind}-demo-v2.pdf`);
    await writeFile(file, content);
    await sql`UPDATE application_documents SET storage_path = ${file}, size_bytes = ${content.length}
              WHERE application_id = ${applicationId} AND kind = ${doc.kind}`;
    fixed++;
  }
  return fixed;
}

/**
 * Örnek onaylı başvuruları (EK-1/EK-1A PDF + EK-3 xlsx ile) ekler. Aynı öğrencide aynı tarihli başvuru
 * varsa eklemez, yalnız diskte kaybolan belgelerini yeniden yazar.
 */
export async function seedDemoApplications(sql: Sql, storageDir: string): Promise<number> {
  let added = 0;
  const [komisyon] = await sql<{ id: string }[]>`SELECT id FROM users WHERE role = 'komisyon' AND NOT is_admin ORDER BY email LIMIT 1`;
  for (const d of DEMOS) {
    const [u] = await sql<{ id: string; department: string }[]>`SELECT id, department FROM users WHERE email = ${d.email}`;
    if (!u) continue;
    const [exists] = await sql<{ id: string }[]>`
      SELECT id FROM applications WHERE student_id = ${u.id} AND start_date IN ${sql([d.form.startDate, ...(d.legacyStartDates ?? [])])}`;
    if (exists) {
      await repairDemoFiles(sql, storageDir, exists.id, d, u.department);
      continue;
    }
    if (await wasDeleted(sql, u.id, [d.form.startDate, ...(d.legacyStartDates ?? [])])) continue;

    const f = d.form;
    const [a] = await sql<{ id: string }[]>`
      INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
      VALUES (${u.id}, 'komisyon_onayladi', ${sql.json(f as never)}, ${f.internshipType}, ${f.startDate}, ${f.endDate}, now(), now())
      RETURNING id`;
    const id = a!.id;
    const dir = path.resolve(storageDir, 'applications', id);
    await mkdir(dir, { recursive: true });

    const { ek1Kind, ek1, ek3 } = await demoFiles(d, u.department);
    const ek1Path = path.join(dir, `${ek1Kind}-demo-v2.pdf`);
    await writeFile(ek1Path, ek1);
    const ek3Path = path.join(dir, 'ek3-demo.xlsx');
    await writeFile(ek3Path, ek3);
    await sql`
      INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path) VALUES
        (${id}, ${ek1Kind}, ${`${ek1Kind.toUpperCase()}_${f.studentNo}.pdf`}, 'application/pdf', ${ek1.length}, ${ek1Path}),
        (${id}, 'ek3', ${`EK-3_${f.studentNo}.xlsx`}, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ${ek3.length}, ${ek3Path})`;
    await sql`
      INSERT INTO application_events (application_id, actor_id, type, note) VALUES
        (${id}, ${u.id}, 'olusturuldu', 'örnek veri'),
        (${id}, ${u.id}, 'on_kontrol_gecti', NULL),
        (${id}, ${komisyon?.id ?? null}, 'komisyon_onayla', NULL)`;
    added++;
  }
  return added;
}
