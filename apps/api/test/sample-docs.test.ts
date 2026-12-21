import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { type ApplicationForm, extractEntries } from '@baun-staj/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeTckn } from '../src/lib/demo-applications.js';
import { inspectPdf } from '../src/lib/pdf-inspect.js';
import { type Ek1Data, ek1Pdf, type EvaluationData, evaluationPdf, logbookPdf, scanPdf } from '../src/lib/sample-docs.js';

const run = promisify(execFile);

const hasPdftoppm = await run('pdftoppm', ['-v'])
  .then(() => true)
  .catch(() => false);

async function pdfText(file: string): Promise<string> {
  const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { maxBuffer: 20 * 1024 * 1024 });
  return stdout;
}

const sampleForm: ApplicationForm = {
  fullName: 'Ömer Şahin Çelik',
  birthDate: '2004-03-15',
  nationalId: fakeTckn('614829305'),
  studentNo: '202213709099',
  phone: '0535 555 01 99',
  email: 'omer.celik@ogr.balikesir.edu.tr',
  internshipNo: 'I',
  internshipType: 'yaz',
  isPaid: false,
  saturdayIncluded: false,
  startDate: '2026-07-06',
  endDate: '2026-07-10',
  declaredDays: 5,
  companyName: 'Örnek Ege Bilişim Çözümleri A.Ş.',
  isPublicInstitution: false,
  isAbroad: false,
};

const sampleCompany = {
  address: 'Teknopark Balıkesir, Altıeylül / Balıkesir',
  staff: 42,
  phone: '0266 555 90 10',
  email: 'ik@ornek-ege.invalid',
  activity: 'Kurumsal Yazılım Geliştirme',
  engineers: '10 (Bilgisayar Mühendisi)',
  taxOffice: 'Kurtdereli V.D.',
  vkn: '5091827364',
};

const sampleEmployer = {
  name: 'Gökhan Yılmaz',
  title: 'Yazılım Müdürü',
  email: 'gokhan.yilmaz@ornek-ege.invalid',
  phone: '0266 555 90 11',
};

describe('sahte belge üretimi (sample-docs)', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'staj-sample-docs-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('EK-1 ve EK-1A dijital PDF metinlerini Türkçe karakterlerle doğru üretir', async () => {
    const ek1Data: Ek1Data = {
      kind: 'ek1',
      form: sampleForm,
      company: sampleCompany,
      employer: sampleEmployer,
    };
    const ek1Path = path.join(dir, 'ek1.pdf');
    await writeFile(ek1Path, await ek1Pdf(ek1Data));
    const text = await pdfText(ek1Path);

    expect(text).toContain('ZORUNLU STAJ KABUL FORMU');
    expect(text).toContain('KDYS.FR.0296');
    expect(text).toContain('Ömer Şahin Çelik');
    expect(text).toContain('İŞVEREN VEYA YETKİLİSİNİN');
    expect(text).toContain('Örnek veri: gerçek kişi ve kurumla ilgisi yoktur.');

    const ek1aPath = path.join(dir, 'ek1a.pdf');
    await writeFile(
      ek1aPath,
      await ek1Pdf({
        ...ek1Data,
        kind: 'ek1a',
        form: { ...sampleForm, internshipType: 'donem_ici', selectedWeekdays: [1, 3, 5] },
      }),
    );
    const textA = await pdfText(ek1aPath);
    expect(textA).toContain('KDYS.FR.0297');
    expect(textA).toContain('EK-1A');
    expect(textA).toContain('Dönem içi staj');
  });

  it('staj defterinde tarih yalnızca gün sayfalarının başında geçer ve extractEntries tam eşleşir', async () => {
    const entries = [
      {
        date: '2026-07-06',
        lines: [
          'İşyerine oryantasyon ve bilgi güvenliği eğitimi tamamlandı.',
          'Geliştirme ortamı için Git, Docker ve PostgreSQL kurulumları yapıldı.',
        ],
      },
      {
        date: '2026-07-07',
        lines: [
          'Sipariş servisinin REST uçları incelendi ve hata kayıtları çözümlendi.',
          'Örnek sorgular üzerinde indeks performansı ölçüldü.',
        ],
      },
      {
        date: '2026-07-08',
        lines: [
          'Yönetim paneli için filtreleme bileşeni React ile geliştirildi.',
          'Bileşen testleri yazılıp kod incelemesinden geçirildi.',
        ],
      },
      {
        date: '2026-07-09',
        lines: [
          'Swagger belgeleme dosyası yeni uçlarla güncellendi.',
          'Ekipteki kıdemli mühendislerle haftalık değerlendirme toplantısı yapıldı.',
        ],
      },
      {
        date: '2026-07-10',
        lines: [
          'Birim test kapsamı artırıldı ve CI hattındaki uyarılar giderildi.',
          'Haftalık ilerleme raporu staj sorumlusuna sunuldu.',
        ],
      },
    ];

    const lbPath = path.join(dir, 'defter.pdf');
    await writeFile(
      lbPath,
      await logbookPdf({
        form: sampleForm,
        supervisor: 'Gökhan Yılmaz',
        advisor: 'Dr. Öğr. Üyesi Ayşe Kaya',
        entries,
        company: sampleCompany,
      }),
    );
    const text = await pdfText(lbPath);
    const extracted = extractEntries(text);

    expect(extracted).toHaveLength(entries.length);
    expect(extracted.map((e) => e.date)).toEqual(entries.map((e) => e.date));
    expect(text).toContain('Ömer Şahin Çelik');
    expect(text).toContain('STAJ DEFTERİ');
  });

  it('staj sicil fişi gerekli başlık ve devam satırlarını içerir', async () => {
    const baseEval: EvaluationData = {
      form: sampleForm,
      supervisor: 'Gökhan Yılmaz',
      supervisorTitle: 'Yazılım Müdürü',
      grades: ['A', 'A', 'B', 'A', 'A'],
      attendedDays: 20,
      absentDays: 0,
      result: 'olumlu',
      stamped: true,
      topic: 'Kurumsal Web Yazılım Geliştirme',
      sections: 'Yazılım ve Test Birimi',
      company: sampleCompany,
    };

    const evPath = path.join(dir, 'sicil.pdf');
    await writeFile(evPath, await evaluationPdf(baseEval));
    const text = await pdfText(evPath);

    expect(text).toContain('STAJ SİCİL FİŞİ');
    expect(text).toContain('Devam ettiği gün: 20');
    expect(text).toContain('Devamsızlık: 0');
    expect(text).toContain('Genel değerlendirme: BAŞARILI');
    expect(text).toMatch(/ka[sş]e/i);
    expect(text).toMatch(/imza/i);

    // stamped=false iken metinde kaşe/mühür geçmez (MockProvider uyumu)
    const unstampedPath = path.join(dir, 'sicil-kasesiz.pdf');
    await writeFile(unstampedPath, await evaluationPdf({ ...baseEval, stamped: false, attendedDays: 17, absentDays: 3 }));
    const unstampedText = await pdfText(unstampedPath);
    expect(unstampedText).toContain('Devam ettiği gün: 17');
    expect(unstampedText).toMatch(/imza/i);
    expect(unstampedText).not.toMatch(/ka[sş]e|m[uü]h[uü]r/i);
  });

  it.skipIf(!hasPdftoppm)('scanPdf metin katmanı olmayan taranmış sayfalar üretir', async () => {
    const preEk1 = await ek1Pdf(
      {
        kind: 'ek1',
        form: sampleForm,
        company: sampleCompany,
        employer: sampleEmployer,
      },
      { handwritten: true },
    );
    const scannedEk1 = await scanPdf(preEk1);
    expect(scannedEk1).not.toBeNull();
    const scannedEk1Path = path.join(dir, 'ek1-taranmis.pdf');
    await writeFile(scannedEk1Path, scannedEk1!);

    expect((await pdfText(scannedEk1Path)).trim()).toBe('');
    const info1 = await inspectPdf(scannedEk1Path, 5);
    expect(info1).not.toBeNull();
    expect(info1!.pages).toBe(1);
    expect(info1!.scannedPages).toBe(1);

    // Çok sayfalı belge: kapak + 2 gün = 3 sayfa
    const preLb = await logbookPdf(
      {
        form: sampleForm,
        supervisor: 'Gökhan Yılmaz',
        advisor: 'Dr. Öğr. Üyesi Ayşe Kaya',
        entries: [
          { date: '2026-07-06', lines: ['Oryantasyon eğitimi ve geliştirme ortamı kurulumu yapıldı.'] },
          { date: '2026-07-07', lines: ['Servis uçları test edilip birim testleri eklendi.'] },
        ],
        company: sampleCompany,
      },
      { handwritten: true },
    );
    const scannedLb = await scanPdf(preLb);
    expect(scannedLb).not.toBeNull();
    const scannedLbPath = path.join(dir, 'defter-taranmis.pdf');
    await writeFile(scannedLbPath, scannedLb!);

    expect((await pdfText(scannedLbPath)).trim()).toBe('');
    const infoLb = await inspectPdf(scannedLbPath, 5);
    expect(infoLb).not.toBeNull();
    expect(infoLb!.pages).toBe(3);
    expect(infoLb!.scannedPages).toBe(3);
  });
});
