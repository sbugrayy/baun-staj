import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type ApplicationForm, listWorkdays } from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { wasDeleted } from './remove-application.js';
import type { LlmProvider } from '../llm/types.js';
import { reviewEvaluation } from '../logbook/evaluation.js';
import { type ReviewDeps, reviewLogbook } from '../logbook/service.js';
import { rowFromForm, studentEk3Template } from '../mail/ek3.js';
import { fileExists } from './files.js';
import { fakeIban, fakeTckn } from './demo-applications.js';
import { type Ek1Data, ek1Pdf, evaluationPdf, logbookPdf, scanPdf } from './sample-docs.js';

/**
 * Sahte, BİTMİŞ stajlar: staj defteri ve sicil fişi ekranlarını denemek için.
 * 2026 yazında yapılmış, komisyonca onaylanmış ve staj bürosuna iletilmiş sayılır.
 *  - Mehmet Kaya: eksiksiz defter, sicil fişi ulaşmış (komisyon kararı bekliyor).
 *  - Can Öztürk: kusurlu defter (son 3 gün yok, 15 Temmuz tatilinde kayıt, iki gün kopya), sicil fişi yok.
 * Kişiler, işyerleri ve numaralar uydurmadır.
 */

const ascii = (s: string) =>
  s.replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => ({ ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' })[c]!);

/** Her sayfası ayrı satır listesi olan, pdftotext ile okunabilen PDF (yalnız ASCII, Helvetica). */
export function multiPagePdf(pages: string[][]): Buffer {
  const n = pages.length;
  // Nesneler: 1 katalog, 2 sayfalar, 3 yazı tipi, sonra her sayfa için (sayfa, içerik)
  const objs: string[] = ['<</Type/Catalog/Pages 2 0 R>>', '', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  const kids: string[] = [];
  pages.forEach((lines, i) => {
    const pageNo = 4 + i * 2;
    kids.push(`${pageNo} 0 R`);
    const content = ['BT', '/F1 11 Tf', '50 790 Td', '15 TL', ...lines.map((l) => `(${ascii(l).replace(/[()\\]/g, '')}) '`), 'ET'].join('\n');
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${pageNo + 1} 0 R>>`);
    objs.push(`<</Length ${Buffer.byteLength(content)}>>stream\n${content}\nendstream`);
  });
  objs[1] = `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${n}>>`;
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

const MEHMET_WORK = [
  ['İşyerine oryantasyon: bilgi güvenliği ve KVKK eğitimi aldım.', 'Geliştirme bilgisayarıma Git, Docker ve VS Code kurdum; şirket VPN bağlantısını yaptım.'],
  ['Ekibin mikroservis mimarisini anlatan dokümanı okudum.', 'Sipariş servisinin kaynak kodunu inceledim; Spring Boot katmanlarını çıkardım.'],
  ['İlk görevim: ürün listesi ucuna sayfalama parametresi ekledim.', 'Kıdemli mühendisle kod incelemesi yaptık, isimlendirme uyarılarını düzelttim.'],
  ['PostgreSQL üzerinde yavaş çalışan rapor sorgusunu EXPLAIN ile inceledim.', 'Bileşik indeks ekleyerek sorgu süresini 2.1 saniyeden 180 ms düzeyine indirdim.'],
  ['Birim test kapsamını artırmak için JUnit ile 14 test yazdım.', 'Testlerde ortaya çıkan tarih biçimi hatasını raporladım ve düzelttim.'],
  ['Haftalık sprint değerlendirme toplantısına katıldım.', 'Yaptığım işleri 5 dakikalık kısa bir demoyla ekibe sundum.'],
  ['Docker compose dosyasına Redis önbelleğini ekledim.', 'Ürün detay ucunda önbellek kullanarak yanıtı hızlandırdım; süreyi ölçtüm.'],
  ['Jenkins hattındaki başarısız entegrasyon testini araştırdım.', 'Test veritabanının hazırlanma sırasını değiştirerek sorunu çözdüm.'],
  ['Müşteri destek ekibinin bildirdiği fatura PDF hatasını yeniden ürettim.', 'Türkçe karakter yazı tipi sorununu bulup düzelttim.'],
  ['React ile yönetim panelinde sipariş filtre bileşenini yazdım.', 'Tasarım ekibinin Figma çizimine göre boşluk ve renkleri ayarladım.'],
  ['Filtre bileşeni için Jest ve Testing Library ile testler yazdım.', 'Erişilebilirlik için klavye ile gezinmeyi ekledim.'],
  ['REST API belgelerini Swagger üzerinde güncelledim.', 'Postman koleksiyonunu yeni uçlar ile genişlettim.'],
  ['Log kayıtlarını merkezi toplamak için Grafana Loki kurulumunu izledim.', 'Sipariş servisine yapılandırılmış log ekledim.'],
  ['Güvenlik taramasında çıkan iki bağımlılık açığını güncelledim.', 'Güncelleme sonrası tüm testleri çalıştırıp sonuçları raporladım.'],
  ['Yük testi için k6 ile senaryo yazdım.', 'Saniyede 200 istek altında servisin davranışını ölçüp rapora ekledim.'],
  ['Kullanıcı rollerine göre yetkilendirme ara katmanını inceledim.', 'Eksik yetki kontrolü olan bir ucu bulup düzeltme isteği açtım.'],
  ['Mobil ekibin kullandığı bildirim servisine e-posta şablonu ekledim.', 'Şablonları Türkçe ve İngilizce olarak hazırladım.'],
  ['Staj projemin son eksiklerini tamamladım, kod incelemesinden geçirdim.', 'Proje belgelerini depo wiki sayfasına yazdım.'],
  ['Servis günlüklerinden hata oranını gösteren bir pano hazırladım.', 'Panoyu ekip toplantısında tanıtıp eşik değerlerini birlikte belirledik.'],
  ['Staj sorumluma ve ekibe staj boyunca yaptığım işleri sundum.', 'Geri bildirimleri not aldım; teslim işlemlerini tamamladım.'],
];

const CAN_WORK = [
  ['Oryantasyon ve iş sağlığı güvenliği eğitimi aldım.', 'Sunucu odasını ve ağ topolojisini tanıdım.'],
  ['Kurumun Active Directory yapısını inceledim.', 'Yeni personel için kullanıcı hesapları açma sürecini izledim.'],
  ['Kurumun veri yedekleme planını okudum.', 'Haftalık yedek görevinin günlüklerini kontrol ettim.'],
  ['Demokrasi ve Millî Birlik Günü tatilinde de çalıştım; ağ kablolarını etiketledim.', 'Arızalı iki switch portunu raporladım.'],
  ['Linux sunucularda disk doluluk uyarılarını inceledim.', 'Eski günlük dosyalarını temizleyen betik yazdım.'],
  ['Zabbix ile izleme panellerini inceledim.', 'CPU ve bellek eşik değerlerini ekiple gözden geçirdim.'],
  ['Sanal makine şablonlarını güncelledim.', 'Güncellemeler sonrası hizmetlerin çalıştığını doğruladım.'],
  ['Kullanıcıların bildirdiği yazıcı sorunlarını çözdüm ve kayıt sistemine girdim.', 'Ağ yazıcılarının sürücü dağıtımını grup ilkesi ile yaptım.'],
  ['Kullanıcıların bildirdiği yazıcı sorunlarını çözdüm ve kayıt sistemine girdim.', 'Ağ yazıcılarının sürücü dağıtımını grup ilkesi ile yaptım.'],
  ['Güvenlik duvarı kural listesini inceledim.', 'Kullanılmayan kuralları işaretleyip ekibe liste sundum.'],
  ['Wireshark ile ağ trafiği yakalayıp DNS gecikmesini inceledim.', 'Bulgularımı ağ sorumlusuyla paylaştım.'],
  ['Bulut yedekleme hizmetinin maliyet raporunu hazırladım.', 'Saklama sürelerine göre tasarruf önerisi yazdım.'],
  ['Ansible ile kullanıcı paket kurulumunu otomatikleştiren oyun kitabı yazdım.', 'Test sunucusunda denedim.'],
  ['VPN erişim sorunlarını çözmek için istemci yapılandırmalarını inceledim.', 'Sık karşılaşılan hatalar için kısa bir rehber yazdım.'],
  ['Felaket kurtarma tatbikatına gözlemci olarak katıldım.', 'Tatbikat adımlarını ve sürelerini kaydettim.'],
  ['Envanter yazılımına yeni donanımları girdim.', 'Garanti süresi biten cihazların listesini çıkardım.'],
  ['E-posta sunucusunda istenmeyen posta filtresinin ayarlarını inceledim.', 'Yanlış işaretlenen iletileri raporladım.'],
];

export interface ClosingDemo {
  email: string;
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
  advisor: string;
  /** Defterde kayıt yazılacak tarihler ve içerikleri. */
  entries: (workdays: string[], holidays: string[]) => { date: string; lines: string[] }[];
  supervisor: string;
  supervisorTitle: string;
  topic: string;
  sections: string;
  evaluation?: {
    receivedOn: string;
    via: 'kapali_zarf' | 'posta' | 'eposta' | 'elden';
    result: 'olumlu' | 'olumsuz';
    attendedDays: number;
    absentDays: number;
    /** false: fişte kaşe yok (AI uyarısı görmek için) */
    stamped: boolean;
  };
}

export const CLOSING_DEMOS: ClosingDemo[] = [
  {
    email: 'mehmet.kaya@ogr.balikesir.edu.tr',
    form: {
      fullName: 'Mehmet Kaya',
      birthDate: '2003-09-14',
      nationalId: fakeTckn('402817365'),
      studentNo: '202113709002',
      phone: '0536 702 18 44',
      email: 'mehmet.kaya@ogr.balikesir.edu.tr',
      internshipNo: 'I',
      internshipType: 'yaz',
      isPaid: false,
      saturdayIncluded: false,
      startDate: '2026-07-06',
      endDate: '2026-08-03',
      declaredDays: 20,
      companyName: 'Ege Dijital Yazılım Hizmetleri A.Ş.',
      isPublicInstitution: false,
      isAbroad: false,
    },
    company: {
      address: 'Teknopark Balıkesir, Çağış Yerleşkesi, Altıeylül / Balıkesir',
      staff: 48,
      phone: '0266 555 30 10',
      email: 'ik@egedijital-ornek.invalid',
      activity: 'Kurumsal Web ve Mikroservis Yazılım Geliştirme',
      engineers: '14 (Bilgisayar Mühendisi)',
      vkn: '4820193756',
      taxOffice: 'Kurtdereli V.D.',
      bank: 'Örnek Katılım Bankası',
      iban: fakeIban('0012300001928374650104'),
    },
    employer: {
      name: 'Seda Arslan',
      title: 'Kıdemli Bilgisayar Mühendisi',
      email: 'seda.arslan@egedijital-ornek.invalid',
      phone: '0266 555 30 11',
    },
    advisor: 'Dr. Öğr. Üyesi Ahmet Demirtaş',
    entries: (days) => days.map((date, i) => ({ date, lines: MEHMET_WORK[i % MEHMET_WORK.length]! })),
    supervisor: 'Seda Arslan',
    supervisorTitle: 'Kıdemli Bilgisayar Mühendisi',
    topic: 'Kurumsal Web Uygulaması ve Mikroservis Geliştirme',
    sections: 'Yazılım Geliştirme, Veritabanı ve Test Birimi',
    evaluation: { receivedOn: '2026-08-10', via: 'kapali_zarf', result: 'olumlu', attendedDays: 20, absentDays: 0, stamped: true },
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
      internshipNo: 'I',
      internshipType: 'yaz',
      isPaid: false,
      saturdayIncluded: false,
      startDate: '2026-07-13',
      endDate: '2026-08-10',
      declaredDays: 20,
      companyName: 'Karesi Bilgi İşlem Hizmetleri Ltd. Şti.',
      isPublicInstitution: false,
      isAbroad: false,
    },
    company: {
      address: 'Atatürk Mah. İstasyon Cad. No: 42, Karesi / Balıkesir',
      staff: 29,
      phone: '0266 555 62 40',
      email: 'bilgi@karesibilgi-ornek.invalid',
      activity: 'Sistem Yönetimi ve Ağ Altyapı Hizmetleri',
      engineers: '5 (Bilgisayar Mühendisi)',
      vkn: '7390512846',
      taxOffice: 'Karesi V.D.',
      bank: 'Örnek Ticaret Bankası',
      iban: fakeIban('0006400000564738291005'),
    },
    employer: {
      name: 'Burak Çelik',
      title: 'Bilgi İşlem Sistem Yöneticisi',
      email: 'burak.celik@karesibilgi-ornek.invalid',
      phone: '0266 555 62 41',
    },
    advisor: 'Dr. Öğr. Üyesi Merve Korkmaz',
    // Son 3 iş günü yazılmamış, 15 Temmuz (resmi tatil) için kayıt var, 8. ve 9. kayıtlar aynı.
    entries: (days, holidays) => {
      const dates = [...days.slice(0, 2), ...holidays.filter((h) => h === '2026-07-15'), ...days.slice(2, days.length - 3)];
      return dates.map((date, i) => ({ date, lines: CAN_WORK[i % CAN_WORK.length]! }));
    },
    supervisor: 'Burak Çelik',
    supervisorTitle: 'Bilgi İşlem Sistem Yöneticisi',
    topic: 'Kurumsal Ağ Altyapısı ve Sistem Yönetimi',
    sections: 'Sistem Yönetimi, Ağ Güvenliği ve Destek Birimi',
    // Öğrenci kapalı zarfı getirdi; fişte kaşe yok ve devam günü eksik: AI komisyonu uyarır.
    evaluation: { receivedOn: '2026-08-14', via: 'kapali_zarf', result: 'olumlu', attendedDays: 17, absentDays: 3, stamped: false },
  },
];

type Holiday = { date: string; name: string };

/** Örnek bitmiş stajın dosyaları (EK-1 taranmış, EK-3, dijital defter, varsa dijital sicil fişi). */
export async function closingFiles(d: ClosingDemo, holidays: readonly Holiday[]) {
  const f = d.form;
  const ek1Kind = f.internshipType === 'yaz' ? 'ek1' : 'ek1a';
  const ek1Data: Ek1Data = {
    kind: ek1Kind,
    form: f,
    company: d.company,
    employer: d.employer,
  };
  const scannedEk1 = await scanPdf(await ek1Pdf(ek1Data, { handwritten: true }));
  const ek1 = scannedEk1 ?? (await ek1Pdf(ek1Data));

  const row = rowFromForm(f, 'Bilgisayar Mühendisliği');
  row[14] = d.company.address;
  row[15] = d.company.staff;
  row[16] = d.company.phone;
  row[17] = d.company.vkn;
  row[18] = d.company.taxOffice;
  row[19] = d.company.bank;
  row[20] = d.company.iban;
  const ek3 = await studentEk3Template(row);

  const workdays = listWorkdays(f.startDate, f.endDate, { saturday: f.saturdayIncluded, holidays: [...holidays] });
  const entries = d.entries(workdays, holidays.map((h) => h.date));
  const pdf = await logbookPdf({
    form: f,
    supervisor: d.supervisor,
    advisor: d.advisor,
    entries,
    company: d.company,
  });

  let evaluation: Buffer | undefined;
  if (d.evaluation) {
    const e = d.evaluation;
    const grades: [string, string, string, string, string] =
      e.result === 'olumlu' ? ['A', 'A', 'B', 'A', 'A'] : ['C', 'D', 'C', 'D', 'C'];
    evaluation = await evaluationPdf({
      form: f,
      supervisor: d.supervisor,
      supervisorTitle: d.supervisorTitle,
      grades,
      attendedDays: e.attendedDays,
      absentDays: e.absentDays,
      result: e.result,
      stamped: e.stamped,
      topic: d.topic,
      sections: d.sections,
      company: d.company,
    });
  }
  return { ek1, ek3, logbook: pdf, evaluation };
}

/**
 * Daha önce eklenmiş örnek bitmiş stajın diskte kaybolan ya da eski sürüm ('-v2' içermeyen)
 * dosyalarını yeniden yazar. Yalnız seed'in eklediği ("örnek veri" notlu) başvurulara dokunur;
 * aynı tarihli gerçek/test kaydı onarılmaz. Defter yenilendiyse defter yeniden incelenir;
 * sicil fişi yenilendiyse yalnız dosya değiştirilir.
 */
async function repairClosingFiles(deps: ReviewDeps, storageDir: string, id: string, d: ClosingDemo, holidays: Holiday[]): Promise<number> {
  const { sql } = deps;
  const [demo] = await sql`SELECT 1 FROM application_events WHERE application_id = ${id} AND type = 'olusturuldu' AND note = 'örnek veri'`;
  if (!demo) return 0;
  const docs = await sql<{ kind: string; storagePath: string }[]>`
    SELECT kind, storage_path AS "storagePath" FROM application_documents WHERE application_id = ${id}`;
  const [lb] = await sql<{ id: string; storagePath: string }[]>`SELECT id, storage_path AS "storagePath" FROM logbooks WHERE application_id = ${id}`;
  const [ev] = await sql<{ storagePath: string | null }[]>`SELECT storage_path AS "storagePath" FROM evaluation_forms WHERE application_id = ${id}`;
  const fixDocs = [];
  for (const doc of docs) {
    const missing = !(await fileExists(doc.storagePath));
    const outdated = doc.kind === 'ek1' && !doc.storagePath.includes('-v2');
    if (missing || outdated) fixDocs.push(doc);
  }
  const fixLogbook = !!lb && (!(await fileExists(lb.storagePath)) || !lb.storagePath.includes('-v2'));
  const fixEvaluation = !!ev?.storagePath && !!d.evaluation && (!(await fileExists(ev.storagePath)) || !ev.storagePath.includes('-v2'));
  if (!fixDocs.length && !fixLogbook && !fixEvaluation) return 0;

  const files = await closingFiles(d, holidays);
  let fixed = 0;
  if (fixDocs.length) {
    const dir = path.resolve(storageDir, 'applications', id);
    await mkdir(dir, { recursive: true });
    for (const doc of fixDocs) {
      const content = doc.kind === 'ek3' ? files.ek3 : doc.kind === 'ek1' ? files.ek1 : null;
      if (!content) continue;
      const file = path.join(dir, doc.kind === 'ek3' ? 'ek3-demo.xlsx' : 'ek1-demo-v2.pdf');
      await writeFile(file, content);
      await sql`UPDATE application_documents SET storage_path = ${file}, size_bytes = ${content.length}
                WHERE application_id = ${id} AND kind = ${doc.kind}`;
      fixed++;
    }
  }
  if (fixEvaluation && files.evaluation) {
    const dir = path.resolve(storageDir, 'evaluation-forms', id);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'sicil-v2-demo.pdf');
    await writeFile(file, files.evaluation);
    await sql`UPDATE evaluation_forms SET storage_path = ${file}, size_bytes = ${files.evaluation.length} WHERE application_id = ${id}`;
    fixed++;
  }
  if (fixLogbook && lb) {
    const dir = path.resolve(storageDir, 'logbooks', id);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'defter-v2-demo.pdf');
    await writeFile(file, files.logbook);
    await sql`UPDATE logbooks SET storage_path = ${file}, size_bytes = ${files.logbook.length} WHERE id = ${lb.id}`;
    await reviewLogbook(deps, lb.id);
    fixed++;
  }
  return fixed;
}

/** Örnek bitmiş stajları (onaylı başvuru + staj bürosu kaydı + defter + gerekirse sicil fişi) ekler. Varsa atlar. */
export async function seedDemoClosings(sql: Sql, storageDir: string, llm: LlmProvider, now = () => new Date()): Promise<number> {
  const [komisyon] = await sql<{ id: string }[]>`SELECT id FROM users WHERE role = 'komisyon' AND NOT is_admin ORDER BY email LIMIT 1`;
  if (!komisyon) return 0;
  const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays`;
  let added = 0;
  let dispatchId: string | null = null;
  let rowNo = 0;

  for (const d of CLOSING_DEMOS) {
    const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${d.email}`;
    if (!u) continue;
    const f = d.form;
    const [exists] = await sql<{ id: string }[]>`SELECT id FROM applications WHERE student_id = ${u.id} AND start_date = ${f.startDate}`;
    if (exists) {
      await repairClosingFiles({ sql, llm, now, log: (m, err) => console.warn(m, err) }, storageDir, exists.id, d, [...holidays]);
      continue;
    }
    if (await wasDeleted(sql, u.id, [f.startDate])) continue;

    const [a] = await sql<{ id: string }[]>`
      INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at, created_at)
      VALUES (${u.id}, 'komisyon_onayladi', ${sql.json(f as never)}, ${f.internshipType}, ${f.startDate}, ${f.endDate},
              '2026-06-10T09:00:00Z', '2026-06-10T09:00:00Z', '2026-06-10T09:00:00Z')
      RETURNING id`;
    const id = a!.id;
    const dir = path.resolve(storageDir, 'applications', id);
    await mkdir(dir, { recursive: true });
    const files = await closingFiles(d, holidays);
    const ek1 = files.ek1;
    const ek1Path = path.join(dir, 'ek1-demo-v2.pdf');
    await writeFile(ek1Path, ek1);
    await sql`INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path)
              VALUES (${id}, 'ek1', ${`EK-1_${f.studentNo}.pdf`}, 'application/pdf', ${ek1.length}, ${ek1Path})`;
    const ek3 = files.ek3;
    const ek3Path = path.join(dir, 'ek3-demo.xlsx');
    await writeFile(ek3Path, ek3);
    await sql`INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path)
              VALUES (${id}, 'ek3', ${`EK-3_${f.studentNo}.xlsx`}, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ${ek3.length}, ${ek3Path})`;
    await sql`
      INSERT INTO application_events (application_id, actor_id, type, note, created_at) VALUES
        (${id}, ${u.id}, 'olusturuldu', 'örnek veri', '2026-06-10T09:00:00Z'),
        (${id}, ${u.id}, 'on_kontrol_gecti', NULL, '2026-06-10T09:01:00Z'),
        (${id}, ${komisyon.id}, 'komisyon_onayla', NULL, '2026-06-15T10:00:00Z'),
        (${id}, ${komisyon.id}, 'staj_burosuna_iletildi', NULL, '2026-06-20T10:00:00Z')`;

    // Staj bürosuna iletilmiş say (gönderim ekranında bekleyen olarak görünmesin)
    if (!dispatchId) {
      const [disp] = await sql<{ id: string }[]>`
        INSERT INTO bureau_dispatches (created_by, recipient, subject, body, status, transport, attempts, created_at, sent_at)
        VALUES (${komisyon.id}, 'stajburosu@balikesir.edu.tr', 'Bilgisayar Mühendisliği zorunlu staj listesi (örnek veri)',
                'Örnek veri: 2026 yazı onaylı stajlar.', 'kaydedildi', 'ornek', 1, '2026-06-20T10:00:00Z', '2026-06-20T10:00:00Z')
        RETURNING id`;
      dispatchId = disp!.id;
    }
    await sql`INSERT INTO bureau_dispatch_items (dispatch_id, application_id, row_no, ek3_source, ek1_kind)
              VALUES (${dispatchId}, ${id}, ${++rowNo}, 'form', 'ek1')`;

    // Staj defteri: kapak + her gün bir sayfa
    const pdf = files.logbook;
    const lbDir = path.resolve(storageDir, 'logbooks', id);
    await mkdir(lbDir, { recursive: true });
    const lbPath = path.join(lbDir, 'defter-v2-demo.pdf');
    await writeFile(lbPath, pdf);
    const uploadedAt = `${f.endDate}T15:00:00Z`;
    const [lb] = await sql<{ id: string }[]>`
      INSERT INTO logbooks (application_id, original_name, size_bytes, storage_path, uploaded_at)
      VALUES (${id}, ${`Staj_Defteri_${f.studentNo}.pdf`}, ${pdf.length}, ${lbPath}, ${uploadedAt}) RETURNING id`;
    await sql`INSERT INTO application_events (application_id, actor_id, type, created_at) VALUES (${id}, ${u.id}, 'defter_yuklendi', ${uploadedAt})`;
    await reviewLogbook({ sql, llm, now, log: (m, err) => console.warn(m, err) }, lb!.id);

    if (d.evaluation) {
      const e = d.evaluation;
      const ev = files.evaluation!;
      const evDir = path.resolve(storageDir, 'evaluation-forms', id);
      await mkdir(evDir, { recursive: true });
      const evPath = path.join(evDir, 'sicil-v2-demo.pdf');
      await writeFile(evPath, ev);
      await sql`
        INSERT INTO evaluation_forms (application_id, received_via, received_on, employer_result, note, original_name, mime_type, size_bytes, storage_path, uploaded_by, uploaded_at, envelope_sealed)
        VALUES (${id}, ${e.via}, ${e.receivedOn}, ${e.result}, 'Örnek veri: zarf kapalı teslim alındı', 'sicil-fisi.pdf', 'application/pdf',
                ${ev.length}, ${evPath}, ${komisyon.id}, ${`${e.receivedOn}T11:00:00Z`}, true)`;
      await sql`INSERT INTO application_events (application_id, actor_id, type, note, created_at)
                VALUES (${id}, ${komisyon.id}, 'sicil_fisi_alindi', 'Öğrenci kapalı zarfla teslim etti', ${`${e.receivedOn}T11:00:00Z`})`;
      await reviewEvaluation({ sql, llm, now, log: (m, err) => console.warn(m, err) }, id);
    }
    added++;
  }
  return added;
}
