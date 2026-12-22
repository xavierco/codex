"use client";

import { useState } from "react";
import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";
import PaymentFields from "@/components/PaymentFields";

type Props = { action: (s: FormState, f: FormData) => Promise<FormState>; balance: number; today: string; savedRate: string };

export default function PaymentForm({ action, balance, today, savedRate }: Props) {
  const [rate, setRate] = useState(savedRate);
  return (
    <ActionForm action={action} submit="Registrar pago" resetOnOk>
      <div className="row">
        <label>Fecha <input type="date" name="date" defaultValue={today} max={today} required /></label>
        <label>Tasa BCV <input name="rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} required /></label>
      </div>
      <PaymentFields key={balance} balance={balance} rate={rate} />
    </ActionForm>
  );
}
