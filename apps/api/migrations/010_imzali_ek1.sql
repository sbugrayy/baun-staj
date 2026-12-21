-- İmzalı EK-1/EK-1A: staj bürosu/komisyon tarafından yüklenen, imzalanmış form; öğrenci yükleyemez.
ALTER TABLE application_documents DROP CONSTRAINT application_documents_kind_check;
ALTER TABLE application_documents
  ADD CONSTRAINT application_documents_kind_check
  CHECK (kind IN ('ek1', 'ek1a', 'ek2', 'ek3', 'transkript', 'ek1_imzali'));
