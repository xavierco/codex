/**
 * El icono de soporte: una muelita con diadema y micrófono. Hereda el color del botón y es decorativo
 * (el nombre lo da «Soporte 24/7»). La carita solo se ve donde hay tamaño (CSS: .muela-soporte .cara).
 */
export default function MuelaSoporte() {
  return (
    <svg className="muela-soporte" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 15v-2C4.5 6.600 9.600 2 16 2s11.500 4.600 11.500 11v2" />
      <path d="M12.500 8.200c-2.800-.4-4.300 1.900-3.800 5 .4 2.500 1.700 3.600 2.100 6.300.4 3.300 1 8 2.900 8 1.800 0 1.200-5.300 2.300-5.300s.5 5.300 2.300 5.300c1.900 0 2.500-4.700 2.900-8 .4-2.700 1.700-3.800 2.100-6.300.5-3.100-1-5.400-3.800-5-1.500.2-2.3 1-3.500 1s-2-.8-3.500-1Z" />
      <g fill="currentColor">
        <rect x="1.500" y="13" width="5" height="10" rx="2.500" />
        <rect x="25.500" y="13" width="5" height="10" rx="2.500" />
        <circle cx="21.500" cy="28.200" r="1.900" />
      </g>
      <path d="M28 23c0 3.200-2.500 5.200-6 5.200" />
      <g className="cara">
        <path d="M13.600 13.600h.01M18.400 13.600h.01" strokeWidth="2.400" />
        <path d="M13.800 16.800q2.200 1.900 4.400 0" />
      </g>
    </svg>
  );
}
