"use client";

export default function PrintButton({ children = "Imprimir o guardar PDF" }: { children?: string }) {
  return <button type="button" className="button" onClick={() => window.print()}>{children}</button>;
}
