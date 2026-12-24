import postgres from 'postgres';

export type Sql = postgres.Sql;
/** Havuz ya da açık bir işlem (transaction): ikisinde de çalışan sorgular için. */
export type Tx = postgres.ISql;

export function createSql(url: string): Sql {
  return postgres(url, {
    max: 10,
    onnotice: () => {},
    types: {
      // date sütunlarını Date yerine 'YYYY-MM-DD' metni olarak al
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
  });
}
