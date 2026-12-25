import logo from '../assets/baun-logo.webp';

/** Üniversitenin logosu. Yanında her zaman sistemin adı yazdığı için ekran okuyucuya ayrıca söylenmez. */
export function Logo() {
  return <img className="brand-mark" src={logo} alt="" width="192" height="192" />;
}
