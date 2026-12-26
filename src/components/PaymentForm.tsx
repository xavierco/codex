"use client";

import { useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import CampoTasa from "@/components/CampoTasa";
import PaymentFields from "@/components/PaymentFields";
import type { TasaDia } from "@/lib/rates";

type Props = { action: (s: FormState, f: FormData) => Promise<FormState>; balance: number; today: string; tasa: TasaDia; sedes?: { id: string; name: string }[] };

export default function PaymentForm({ action, balance, today, tasa, sedes }: Props) {
  const [rate, setRate] = useState(tasa.valor);
  return (
    <ActionForm action={action} submit="Registrar pago" resetOnOk idempotent>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={today} max={today} required /></label>
        <CampoTasa inicial={tasa} etiqueta="Tasa BCV" requerido onValor={setRate} />
      </div>
      <PaymentFields key={balance} balance={balance} rate={rate} sedes={sedes} />
    </ActionForm>
  );
}
