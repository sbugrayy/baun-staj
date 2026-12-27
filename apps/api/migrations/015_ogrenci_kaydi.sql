-- Öğrencinin kendi kaydı: numarasını yazar, okul e-postasına giden tek kullanımlık bağlantıyla hesabını açar.
-- Hesap (users) ancak bağlantı kullanılınca oluşur; doğrulanmamış numara burada bekler ve süresi dolunca silinir.
CREATE TABLE registrations (
  token_hash  bytea PRIMARY KEY,
  student_no  text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX registrations_student_no ON registrations (student_no);
