-- Kayıt okul e-postası dışındaki adreslerle de açılır: bağlantı artık adrese bağlıdır. Okul adresinde öğrenci numarası
-- adresten bellidir; diğerlerinde boş durur ve öğrenci son adımda yazar.
ALTER TABLE registrations ADD COLUMN email text;
UPDATE registrations SET email = student_no || '@baun.edu.tr';
ALTER TABLE registrations ALTER COLUMN email SET NOT NULL, ALTER COLUMN student_no DROP NOT NULL;
DROP INDEX registrations_student_no;
CREATE INDEX registrations_email ON registrations (email);
