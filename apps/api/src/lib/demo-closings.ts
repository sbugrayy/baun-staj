import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type ApplicationForm, gunAdi, listWorkdays, trDate } from '@baun-staj/shared';
import type { Sql } from '../db.js';
import type { LlmProvider } from '../llm/types.js';
import { reviewEvaluation } from '../logbook/evaluation.js';
import { type ReviewDeps, reviewLogbook } from '../logbook/service.js';
import { rowFromForm, studentEk3Template } from '../mail/ek3.js';
import { fileExists } from './files.js';
import { fakeTckn, simplePdf } from './demo-applications.js';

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
  ['Isyerine oryantasyon: bilgi guvenligi ve KVKK egitimi aldim.', 'Gelistirme bilgisayarima Git, Docker ve VS Code kurdum; sirket VPN baglantisini yaptim.'],
  ['Ekibin mikroservis mimarisini anlatan dokumani okudum.', 'Siparis servisinin kaynak kodunu inceledim; Spring Boot katmanlarini cikardim.'],
  ['Ilk gorevim: urun listesi ucuna sayfalama parametresi ekledim.', 'Kidemli muhendisle kod incelemesi yaptik, isimlendirme uyarilarini duzelttim.'],
  ['PostgreSQL uzerinde yavas calisan rapor sorgusunu EXPLAIN ile inceledim.', 'Bilesik indeks ekleyerek sorgu suresini 2.1 saniyeden 180 ms ye indirdim.'],
  ['Birim test kapsamini artirmak icin JUnit ile 14 test yazdim.', 'Testlerde ortaya cikan tarih bicimi hatasini raporladim ve duzelttim.'],
  ['Haftalik sprint degerlendirme toplantisina katildim.', 'Yaptigim isleri 5 dakikalik kisa bir demoyla ekibe sundum.'],
  ['Docker compose dosyasina Redis onbellegini ekledim.', 'Urun detay ucunda onbellek kullanarak yaniti hizlandirdim; sureyi olctum.'],
  ['Jenkins hattindaki basarisiz entegrasyon testini arastirdim.', 'Test veritabaninin hazirlanma sirasini degistirerek sorunu cozdum.'],
  ['Musteri destek ekibinin bildirdigi fatura PDF hatasini yeniden urettim.', 'Turkce karakter yazi tipi sorununu bulup duzelttim.'],
  ['React ile yonetim panelinde siparis filtre bilesenini yazdim.', 'Tasarim ekibinin Figma cizimine gore bosluk ve renkleri ayarladim.'],
  ['Filtre bileseni icin Jest ve Testing Library ile testler yazdim.', 'Erisebilirlik icin klavye ile gezinmeyi ekledim.'],
  ['REST API belgelerini Swagger uzerinde guncelledim.', 'Postman koleksiyonunu yeni uclar ile genislettim.'],
  ['Log kayitlarini merkezi toplamak icin Grafana Loki kurulumunu izledim.', 'Siparis servisine yapilandirilmis log ekledim.'],
  ['Guvenlik taramasinda cikan iki bagimlilik acigini guncelledim.', 'Guncelleme sonrasi tum testleri calistirip sonuclari raporladim.'],
  ['Yuk testi icin k6 ile senaryo yazdim.', 'Saniyede 200 istek altinda servisin davranisini olcup rapora ekledim.'],
  ['Kullanici rollerine gore yetkilendirme ara katmanini inceledim.', 'Eksik yetki kontrolu olan bir ucu bulup duzeltme istegi actim.'],
  ['Mobil ekibin kullandigi bildirim servisine e-posta sablonu ekledim.', 'Sablonlari Turkce ve Ingilizce olarak hazirladim.'],
  ['Staj projemin son eksiklerini tamamladim, kod incelemesinden gecirdim.', 'Proje belgelerini depo wiki sayfasina yazdim.'],
  ['Servis gunluklerinden hata oranini gosteren bir pano hazirladim.', 'Panoyu ekip toplantisinda tanitip esik degerlerini birlikte belirledik.'],
  ['Staj sorumluma ve ekibe staj boyunca yaptigim isleri sundum.', 'Geri bildirimleri not aldim; teslim islemlerini tamamladim.'],
];

const CAN_WORK = [
  ['Oryantasyon ve is sagligi guvenligi egitimi aldim.', 'Sunucu odasini ve ag topolojisini tanidim.'],
  ['Kurumun Active Directory yapisini inceledim.', 'Yeni personel icin kullanici hesaplari acma surecini izledim.'],
  ['Kurumun veri yedekleme planini okudum.', 'Haftalik yedek gorevinin gunluklerini kontrol ettim.'],
  ['Demokrasi ve Milli Birlik Gunu tatilinde de calistim; ag kablolarini etiketledim.', 'Arizali iki switch portunu raporladim.'],
  ['Linux sunucularda disk doluluk uyarilarini inceledim.', 'Eski gunluk dosyalarini temizleyen betik yazdim.'],
  ['Zabbix ile izleme panellerini inceledim.', 'CPU ve bellek esik degerlerini ekiple gozden gecirdim.'],
  ['Sanal makine sablonlarini guncelledim.', 'Guncellemeler sonrasi hizmetlerin calistigini dogruladim.'],
  ['Kullanicilarin bildirdigi yazici sorunlarini cozdum ve kayit sistemine girdim.', 'Ag yazicilarinin surucu dagitimini grup ilkesi ile yaptim.'],
  ['Kullanicilarin bildirdigi yazici sorunlarini cozdum ve kayit sistemine girdim.', 'Ag yazicilarinin surucu dagitimini grup ilkesi ile yaptim.'],
  ['Guvenlik duvari kural listesini inceledim.', 'Kullanilmayan kurallari isaretleyip ekibe liste sundum.'],
  ['Wireshark ile ag trafigi yakalayip DNS gecikmesini inceledim.', 'Bulgularimi ag sorumlusuyla paylastim.'],
  ['Bulut yedekleme hizmetinin maliyet raporunu hazirladim.', 'Saklama surelerine gore tasarruf onerisi yazdim.'],
  ['Ansible ile kullanici paket kurulumunu otomatiklestiren oyun kitabi yazdim.', 'Test sunucusunda denedim.'],
  ['VPN erisim sorunlarini cozmek icin istemci yapilandirmalarini inceledim.', 'Sik karsilasilan hatalar icin kisa bir rehber yazdim.'],
  ['Felaket kurtarma tatbikatina gozlemci olarak katildim.', 'Tatbikat adimlarini ve surelerini kaydettim.'],
  ['Envanter yazilimina yeni donanimlari girdim.', 'Garanti suresi biten cihazlarin listesini cikardim.'],
  ['E-posta sunucusunda istenmeyen posta filtresinin ayarlarini inceledim.', 'Yanlis isaretlenen iletileri raporladim.'],
];

interface ClosingDemo {
  email: string;
  form: ApplicationForm;
  /** Defterde kayıt yazılacak tarihler ve içerikleri. */
  entries: (workdays: string[], holidays: string[]) => { date: string; lines: string[] }[];
  supervisor: string;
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

const DEMOS: ClosingDemo[] = [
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
    entries: (days) => days.map((date, i) => ({ date, lines: MEHMET_WORK[i % MEHMET_WORK.length]! })),
    supervisor: 'Bilgisayar Muhendisi Seda Arslan',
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
    // Son 3 iş günü yazılmamış, 15 Temmuz (resmi tatil) için kayıt var, 8. ve 9. kayıtlar aynı.
    entries: (days, holidays) => {
      const dates = [...days.slice(0, 2), ...holidays.filter((h) => h === '2026-07-15'), ...days.slice(2, days.length - 3)];
      return dates.map((date, i) => ({ date, lines: CAN_WORK[i % CAN_WORK.length]! }));
    },
    supervisor: 'Sistem Yoneticisi Burak Celik',
    // Öğrenci kapalı zarfı getirdi; fişte kaşe yok ve devam günü eksik: AI komisyonu uyarır.
    evaluation: { receivedOn: '2026-08-14', via: 'kapali_zarf', result: 'olumlu', attendedDays: 17, absentDays: 3, stamped: false },
  },
];

type Holiday = { date: string; name: string };

/** Örnek bitmiş stajın dosyaları (EK-1, EK-3, defter, varsa sicil fişi); ilk eklemede ve onarımda aynı içerik. */
async function closingFiles(d: (typeof DEMOS)[number], holidays: readonly Holiday[]) {
  const f = d.form;
  const ek1 = simplePdf([
    'EK-1 ZORUNLU STAJ KABUL FORMU (YAZ)  KDYS.FR.0296  Rev. 00',
    'SAHTE ORNEK VERI - GERCEK KISI VE KURUMLA ILGISI YOKTUR',
    `Adi Soyadi: ${ascii(f.fullName)}   Ogrenci No: ${f.studentNo}`,
    `Staj-${f.internshipNo}  Baslama: ${f.startDate}  Bitis: ${f.endDate}  Gun: ${f.declaredDays}`,
    `Isyeri: ${ascii(f.companyName)}`,
    'Isyeri Yetkilisi: Imza / Kase  [imzali]',
  ]);
  const ek3 = await studentEk3Template(rowFromForm(f, 'Bilgisayar Mühendisliği'));
  const workdays = listWorkdays(f.startDate, f.endDate, { saturday: f.saturdayIncluded, holidays: [...holidays] });
  const entries = d.entries(workdays, holidays.map((h) => h.date));
  const pdf = multiPagePdf([
    [
      'BALIKESIR UNIVERSITESI MUHENDISLIK FAKULTESI',
      'BILGISAYAR MUHENDISLIGI BOLUMU',
      `STAJ DEFTERI - STAJ-${f.internshipNo}`,
      '',
      'SAHTE ORNEK VERI - GERCEK KISI VE KURUMLA ILGISI YOKTUR',
      '',
      `Ogrencinin Adi Soyadi: ${f.fullName}`,
      `Ogrenci No: ${f.studentNo}`,
      `Staj Yeri: ${f.companyName}`,
      `Staj Tarihleri: ${trDate(f.startDate)} - ${trDate(f.endDate)} (${f.declaredDays} is gunu)`,
      `Staj Sorumlusu: ${d.supervisor}`,
    ],
    ...entries.map((e) => [
      `Tarih: ${trDate(e.date)} ${gunAdi(e.date)}`,
      '',
      'Yapilan Calisma:',
      ...e.lines,
      '',
      `Staj Sorumlusu: ${d.supervisor}   Imza / Kase [imzali]`,
    ]),
  ]);
  let evaluation: Buffer | undefined;
  if (d.evaluation) {
    const e = d.evaluation;
    evaluation = simplePdf([
      'STAJ SICIL FISI (ISYERI DEGERLENDIRME FORMU)',
      'SAHTE ORNEK VERI - GERCEK KISI VE KURUMLA ILGISI YOKTUR',
      `Ogrenci: ${ascii(f.fullName)}`,
      `Ogrenci No: ${f.studentNo}`,
      `Isyeri: ${ascii(f.companyName)}`,
      `Staj: ${trDate(f.startDate)} - ${trDate(f.endDate)}`,
      `Devam ettigi gun: ${e.attendedDays}   Devamsizlik: ${e.absentDays}`,
      'Ise ilgi: Pekiyi   Sorumluluk: Pekiyi   Ogrenme hizi: Iyi   Iletisim: Pekiyi',
      `Genel degerlendirme: ${e.result === 'olumlu' ? 'BASARILI' : 'BASARISIZ'}`,
      `Staj Sorumlusu: ${ascii(d.supervisor)}   Imza [imzali]${e.stamped ? '   Kase [kaseli]' : ''}`,
    ]);
  }
  return { ek1, ek3, logbook: pdf, evaluation };
}

/**
 * Daha önce eklenmiş örnek bitmiş stajın diskte kaybolan dosyalarını yeniden yazar. Canlıda dosyalar
 * container içine yazılıp her derlemede siliniyordu (STORAGE_DIR, 2026-12-21). Yalnız seed'in eklediği
 * ("örnek veri" notlu) başvurulara dokunur; aynı tarihli gerçek/test kaydı onarılmaz. Defter dosyası
 * kaybolmuşsa defter yeniden incelenir (dosyasız incelemenin boş raporu üzerine yazılır).
 */
async function repairClosingFiles(deps: ReviewDeps, storageDir: string, id: string, d: (typeof DEMOS)[number], holidays: Holiday[]): Promise<number> {
  const { sql } = deps;
  const [demo] = await sql`SELECT 1 FROM application_events WHERE application_id = ${id} AND type = 'olusturuldu' AND note = 'örnek veri'`;
  if (!demo) return 0;
  const docs = await sql<{ kind: string; storagePath: string }[]>`
    SELECT kind, storage_path AS "storagePath" FROM application_documents WHERE application_id = ${id}`;
  const [lb] = await sql<{ id: string; storagePath: string }[]>`SELECT id, storage_path AS "storagePath" FROM logbooks WHERE application_id = ${id}`;
  const [ev] = await sql<{ storagePath: string | null }[]>`SELECT storage_path AS "storagePath" FROM evaluation_forms WHERE application_id = ${id}`;
  const lostDocs = [];
  for (const doc of docs) if (!(await fileExists(doc.storagePath))) lostDocs.push(doc);
  const lostLogbook = !!lb && !(await fileExists(lb.storagePath));
  const lostEvaluation = !!ev?.storagePath && !!d.evaluation && !(await fileExists(ev.storagePath));
  if (!lostDocs.length && !lostLogbook && !lostEvaluation) return 0;

  const files = await closingFiles(d, holidays);
  let fixed = 0;
  if (lostDocs.length) {
    const dir = path.resolve(storageDir, 'applications', id);
    await mkdir(dir, { recursive: true });
    for (const doc of lostDocs) {
      const content = doc.kind === 'ek3' ? files.ek3 : doc.kind === 'ek1' ? files.ek1 : null;
      if (!content) continue;
      const file = path.join(dir, doc.kind === 'ek3' ? 'ek3-demo.xlsx' : 'ek1-demo.pdf');
      await writeFile(file, content);
      await sql`UPDATE application_documents SET storage_path = ${file}, size_bytes = ${content.length}
                WHERE application_id = ${id} AND kind = ${doc.kind}`;
      fixed++;
    }
  }
  if (lostEvaluation && files.evaluation) {
    const dir = path.resolve(storageDir, 'evaluation-forms', id);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'sicil-demo.pdf');
    await writeFile(file, files.evaluation);
    await sql`UPDATE evaluation_forms SET storage_path = ${file}, size_bytes = ${files.evaluation.length} WHERE application_id = ${id}`;
    fixed++;
  }
  if (lostLogbook && lb) {
    const dir = path.resolve(storageDir, 'logbooks', id);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'defter-v1-demo.pdf');
    await writeFile(file, files.logbook);
    await sql`UPDATE logbooks SET storage_path = ${file}, size_bytes = ${files.logbook.length} WHERE id = ${lb.id}`;
    await reviewLogbook(deps, lb.id);
    fixed++;
  }
  return fixed;
}

/** Örnek bitmiş stajları (onaylı başvuru + staj bürosu kaydı + defter + gerekirse sicil fişi) ekler. Varsa atlar. */
export async function seedDemoClosings(sql: Sql, storageDir: string, llm: LlmProvider, now = () => new Date()): Promise<number> {
  const [komisyon] = await sql<{ id: string }[]>`SELECT id FROM users WHERE role = 'komisyon' ORDER BY email LIMIT 1`;
  if (!komisyon) return 0;
  const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays`;
  let added = 0;
  let dispatchId: string | null = null;
  let rowNo = 0;

  for (const d of DEMOS) {
    const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${d.email}`;
    if (!u) continue;
    const f = d.form;
    const [exists] = await sql<{ id: string }[]>`SELECT id FROM applications WHERE student_id = ${u.id} AND start_date = ${f.startDate}`;
    if (exists) {
      await repairClosingFiles({ sql, llm, now, log: (m, err) => console.warn(m, err) }, storageDir, exists.id, d, [...holidays]);
      continue;
    }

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
    const ek1Path = path.join(dir, 'ek1-demo.pdf');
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
    const lbPath = path.join(lbDir, 'defter-v1-demo.pdf');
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
      const evPath = path.join(evDir, 'sicil-demo.pdf');
      await writeFile(evPath, ev);
      await sql`
        INSERT INTO evaluation_forms (application_id, received_via, received_on, employer_result, note, original_name, mime_type, size_bytes, storage_path, uploaded_by, uploaded_at, envelope_sealed)
        VALUES (${id}, ${e.via}, ${e.receivedOn}, ${e.result}, 'Örnek veri: zarf kapalı teslim alındı', 'sicil-fisi.pdf', 'application/pdf',
                ${ev.length}, ${evPath}, ${komisyon.id}, ${`${e.receivedOn}T11:00:00Z`}, true)`;
      await sql`INSERT INTO application_events (application_id, actor_id, type, note, created_at)
                VALUES (${id}, ${komisyon.id}, 'sicil_fisi_alindi', 'Öğrenci kapalı zarfla teslim etti', ${`${e.receivedOn}T11:00:00Z`})`;
      await reviewEvaluation({ sql, llm, now, log: (m, err) => console.warn(m, err) }, id, { notify: false });
    }
    added++;
  }
  return added;
}
