"use client";

import type { FormState } from "@/app/actions";
import ActionForm from "@/components/ActionForm";

const MAX_BYTES = 8 * 1024 * 1024;
const SHRINK_OVER = 3 * 1024 * 1024;
const MAX_SIDE = 3000;

/** Las fotos grandes del teléfono se reducen antes de subirlas; lo demás va tal cual. */
async function prepare(data: FormData, required: boolean): Promise<string | void> {
  const file = data.get("file");
  if (!(file instanceof File) || !file.size) return required ? "Seleccione un archivo." : undefined;
  let size = file.size;
  if (file.type.startsWith("image/") && file.size > SHRINK_OVER) {
    try {
      const image = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
      if (blob && blob.size < file.size) {
        data.set("file", blob, "foto.jpg");
        size = blob.size;
      }
    } catch {
      // Si el navegador no puede leerla se intenta con el original.
    }
  }
  if (size > MAX_BYTES) return "El archivo supera los 8 MB.";
}

type Props = {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  children: React.ReactNode;
  submit?: string;
  /** El archivo se puede dejar vacío. */
  optional?: boolean;
};

export default function UploadForm({ action, children, submit = "Subir archivo", optional }: Props) {
  return (
    <ActionForm action={action} submit={submit} resetOnOk prepare={(data) => prepare(data, !optional)}>
      {children}
    </ActionForm>
  );
}
