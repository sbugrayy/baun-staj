import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_HOLIDAYS, listWorkdays } from '@baun-staj/shared';
import { CLOSING_DEMOS } from '../lib/demo-closings.js';
import { type Ek1Data, ek1Pdf, type EvaluationData, evaluationPdf, logbookPdf, scanPdf } from '../lib/sample-docs.js';
import { rowFromForm, studentEk3Template } from '../mail/ek3.js';

/**
 * Tek bir sahte öğrenci (Mehmet Kaya) için tüm örnek belgeleri dijital ve taranmış
 * sürümleriyle verilen klasöre (varsayılan ./ornek-belgeler) üretir.
 */
const outDir = path.resolve(process.argv[2] ?? './ornek-belgeler');
await mkdir(outDir, { recursive: true });

const demo = CLOSING_DEMOS[0]!;
const form = demo.form;

async function writeDoc(name: string, buf: Buffer): Promise<void> {
  const file = path.join(outDir, name);
  await writeFile(file, buf);
  console.log(`Yazıldı: ${name} (${buf.length} bayt)`);
}

async function writeScanned(name: string, prePdf: Buffer): Promise<void> {
  const scanned = await scanPdf(prePdf);
  if (!scanned) {
    console.warn(`Uyarı: pdftoppm bulunamadı veya hata verdi; ${name} atlandı.`);
    return;
  }
  await writeDoc(name, scanned);
}

// 1) EK-1 (Yaz stajı) dijital ve taranmış
const ek1Data: Ek1Data = {
  kind: 'ek1',
  form,
  company: demo.company,
  employer: demo.employer,
};
await writeDoc('EK-1_dijital.pdf', await ek1Pdf(ek1Data));
await writeScanned('EK-1_taranmis.pdf', await ek1Pdf(ek1Data, { handwritten: true }));

// 2) EK-1A (Dönem içi staj) dijital
const ek1aData: Ek1Data = {
  kind: 'ek1a',
  form: {
    ...form,
    internshipNo: 'II',
    internshipType: 'donem_ici',
    selectedWeekdays: [1, 3, 5],
    startDate: '2026-10-05',
    endDate: '2026-11-20',
    declaredDays: 20,
  },
  company: demo.company,
  employer: demo.employer,
  previousDays: 'Staj-I: 20 iş günü (Yaz)',
};
await writeDoc('EK-1A_dijital.pdf', await ek1Pdf(ek1aData));

// 3) EK-3 Excel şablonu
const ek3Row = rowFromForm(form, 'Bilgisayar Mühendisliği');
ek3Row[14] = demo.company.address;
ek3Row[15] = demo.company.staff;
ek3Row[16] = demo.company.phone;
ek3Row[17] = demo.company.vkn;
ek3Row[18] = demo.company.taxOffice;
ek3Row[19] = demo.company.bank;
ek3Row[20] = demo.company.iban;
await writeDoc('EK-3.xlsx', await studentEk3Template(ek3Row));

// 4) Staj defteri dijital ve taranmış
const workdays = listWorkdays(form.startDate, form.endDate, {
  saturday: form.saturdayIncluded,
  holidays: DEFAULT_HOLIDAYS,
});
const entries = demo.entries(
  workdays,
  DEFAULT_HOLIDAYS.map((h) => h.date),
);
const logbookData = {
  form,
  supervisor: demo.supervisor,
  advisor: demo.advisor,
  entries,
  company: demo.company,
};
await writeDoc('Staj_Defteri_dijital.pdf', await logbookPdf(logbookData));
await writeScanned('Staj_Defteri_taranmis.pdf', await logbookPdf(logbookData, { handwritten: true }));

// 5) Staj sicil fişi dijital ve taranmış
const ev = demo.evaluation!;
const evalData: EvaluationData = {
  form,
  supervisor: demo.supervisor,
  supervisorTitle: demo.supervisorTitle,
  grades: ev.result === 'olumlu' ? ['A', 'A', 'B', 'A', 'A'] : ['C', 'D', 'C', 'D', 'C'],
  attendedDays: ev.attendedDays,
  absentDays: ev.absentDays,
  result: ev.result,
  stamped: ev.stamped,
  topic: demo.topic,
  sections: demo.sections,
  company: demo.company,
};
await writeDoc('Sicil_Fisi_dijital.pdf', await evaluationPdf(evalData));
await writeScanned('Sicil_Fisi_taranmis.pdf', await evaluationPdf(evalData, { handwritten: true }));

console.log(`Örnek belgeler hazır: ${outDir}`);
