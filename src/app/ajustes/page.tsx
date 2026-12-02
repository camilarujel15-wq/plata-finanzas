"use client";

import { AppIcon } from "@/components/ui/AppIcon";
import { useState } from "react";
import { Cloud, Download, Upload } from "lucide-react";
import { COLLECTIONS, useStore, type FinanceData } from "@/lib/store/store";
import { useUI } from "@/lib/store/ui";
import { PageHeader, Section, Segmented } from "@/components/ui/bits";
import { buildDemoData } from "@/lib/store/demo";
import { isCloudEnabled } from "@/lib/sync/supabase";
import { signOut, useCloudUser } from "@/lib/sync/auth";
import { CloudLogin } from "@/components/cloud/CloudLogin";
import { useCategoriesByFrequency } from "@/lib/store/selectors";
import { isNative } from "@/lib/native/platform";
import { requestPinWidget } from "@/lib/native/widget";
import { SecuritySection } from "@/components/security/SecuritySection";
import { CurrencySection } from "@/components/settings/CurrencySection";
import { syncNow } from "@/lib/sync/engine";
import { wipeEverything } from "@/lib/sync/wipe";
import { Sheet } from "@/components/ui/Sheet";
import { useRouter } from "next/navigation";

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export default function Ajustes() {
  const s = useStore();
  const toast = useUI((u) => u.toast);

  const exportJson = () => {
    const data = Object.fromEntries(COLLECTIONS.map((c) => [c, s[c]]));
    download(`plata-respaldo-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ version: 1, settings: s.settings, data }, null, 2), "application/json");
  };

  const exportCsv = () => {
    const cat = new Map(s.categories.map((c) => [c.id, c.name]));
    const acc = new Map(s.accounts.map((a) => [a.id, a.name]));
    const head = ["Fecha", "Tipo", "Monto", "Categoría", "Cuenta", "Cuenta destino", "Descripción", "Etiquetas"];
    const lines = s.transactions
      .filter((t) => !t.deletedAt)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((t) =>
        [t.date, { expense: "Gasto", income: "Ingreso", transfer: "Transferencia" }[t.type], (t.amount / 100).toFixed(2), cat.get(t.categoryId ?? "") ?? "", acc.get(t.accountId) ?? "", acc.get(t.toAccountId ?? "") ?? "", t.merchant ?? t.note ?? "", t.tags.join(" ")]
          .map(csvCell)
          .join(","),
      );
    // BOM para que Excel abra bien las tildes.
    download(`plata-movimientos.csv`, "﻿" + [head.join(","), ...lines].join("\n"), "text/csv;charset=utf-8");
  };

  const importJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as { version: number; settings?: object; data: FinanceData };
      if (!parsed.data || !Array.isArray(parsed.data.accounts) || !Array.isArray(parsed.data.transactions)) throw new Error();
      // Respaldos de versiones anteriores pueden no traer colecciones nuevas.
      for (const c of COLLECTIONS) if (!Array.isArray(parsed.data[c])) (parsed.data as unknown as Record<string, unknown[]>)[c] = [];
      if (!confirm("Esto reemplazará los datos de este dispositivo. ¿Continuar?")) return;
      s.replaceAll(parsed.data, parsed.settings);
      toast({ title: "Respaldo restaurado", tone: "success" });
    } catch {
      toast({ title: "Archivo de respaldo inválido", tone: "warn" });
    }
  };

  return (
    <div>
      <PageHeader title="Ajustes" back="/mas" />

      <Section title="Perfil" className="mt-0">
        <div className="card grid gap-4 p-4">
          <div>
            <label className="label" htmlFor="nm">Nombre</label>
            <input id="nm" className="input" value={s.settings.displayName} onChange={(e) => s.setSettings({ displayName: e.target.value })} />
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>
              Ocultar montos
              <span className="block text-xs text-muted">Para revisar la app en público</span>
            </span>
            <button
              role="switch"
              aria-checked={!!s.settings.hideAmounts}
              onClick={() => s.setSettings({ hideAmounts: !s.settings.hideAmounts })}
              className={`relative h-7 w-12 shrink-0 rounded-full transition ${s.settings.hideAmounts ? "bg-brand" : "bg-line"}`}
            >
              <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${s.settings.hideAmounts ? "left-[22px]" : "left-0.5"}`} />
            </button>
          </div>
        </div>
      </Section>

      <SecuritySection />
      <CurrencySection />
      <CloudSection />
      <WidgetSection />

      <Section title="Tus datos">
        <div className="card grid gap-2 p-4">
          <button className="btn-ghost justify-start" onClick={exportCsv}>
            <Download size={16} /> Exportar movimientos (CSV para Excel/Notion)
          </button>
          <button className="btn-ghost justify-start" onClick={exportJson}>
            <Download size={16} /> Descargar respaldo completo (JSON)
          </button>
          <label className="btn-ghost cursor-pointer justify-start">
            <Upload size={16} /> Restaurar respaldo
            <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          </label>
        </div>
      </Section>

      <DataSection />
      <p className="mt-8 text-center text-xs text-muted">Plata 1.0 · Tus datos son tuyos</p>
    </div>
  );
}

function CloudSection() {
  const toast = useUI((u) => u.toast);
  const pending = useStore((s) => s.outbox.length);
  const lastPulledAt = useStore((s) => s.lastPulledAt);
  const { user } = useCloudUser();
  const [busy, setBusy] = useState(false);

  if (!isCloudEnabled()) {
    return (
      <Section title="Respaldo en la nube">
        <div className="card p-4 text-sm leading-relaxed text-muted">
          <Cloud size={20} className="mb-2 text-brand" />
          Esta versión aún no tiene la nube configurada: tus datos viven solo en este celular. Descarga un respaldo abajo mientras tanto.
        </div>
      </Section>
    );
  }

  return (
    <Section title="Respaldo en la nube">
      <div className="card grid gap-4 p-4 text-sm">
        {user ? (
          <>
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pos/12 text-pos">
                <Cloud size={20} />
              </span>
              <div className="min-w-0">
                <div className="truncate font-semibold">{user.email}</div>
                <div className="text-xs text-muted">
                  {pending ? `${pending} cambios por subir` : "Todo respaldado"}
                  {lastPulledAt && ` · ${new Date(lastPulledAt).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" })}`}
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                className="btn-primary flex-1"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await syncNow();
                    toast({ title: "Sincronizado", tone: "success" }, 2000);
                  } catch (e) {
                    toast({ title: "Error al sincronizar", body: e instanceof Error ? e.message : "", tone: "warn" });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Sincronizar ahora
              </button>
              <button className="btn-ghost" onClick={() => signOut()}>Salir</button>
            </div>
          </>
        ) : (
          <>
            <p className="leading-relaxed text-muted">Crea tu cuenta para que tus datos se respalden solos y puedas recuperarlos si cambias o pierdes el celular.</p>
            <CloudLogin />
          </>
        )}
      </div>
    </Section>
  );
}

function WidgetSection() {
  const s = useStore();
  const toast = useUI((u) => u.toast);
  const cats = useCategoriesByFrequency("expense");
  const favs = s.settings.widgetFavorites ?? [];
  const toggle = (id: string) => {
    const next = favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id].slice(-4);
    s.setSettings({ widgetFavorites: next });
  };

  return (
    <Section title="Widget de pantalla de inicio">
      <div className="card grid gap-4 p-4 text-sm">
        <div className="hero p-4">
          <div className="text-[11px] font-semibold text-white">Disponible real</div>
          <div className="text-xl font-semibold">S/ ••••</div>
          <div className="mt-3 grid grid-cols-5 gap-1.5">
            {[...(favs.length ? favs.map((id) => cats.find((c) => c.id === id)).filter(Boolean) : cats.slice(0, 4)), { id: "voice", icon: "i:music", name: "Dictar" }].slice(0, 5).map((c) => (
              <div key={c!.id} className="flex flex-col items-center rounded-xl bg-white/10 py-1.5 text-[9px] text-white/80">
                <AppIcon icon={c!.icon} size={16} />
                <span className="w-full truncate px-1 text-center">{c!.name}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="leading-relaxed text-muted">
          Toca una categoría en el widget, escribe el monto y listo: se guarda sin abrir la app. Elige hasta 4 (si no eliges, se usan las que más usas):
        </p>
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => (
            <button key={c.id} className={`chip ${favs.includes(c.id) ? "chip-on" : ""}`} onClick={() => toggle(c.id)}>
              <AppIcon icon={c.icon} size={15} className="shrink-0" /> {c.name}
            </button>
          ))}
        </div>
        {isNative() ? (
          <button
            className="btn-dark"
            onClick={async () => {
              const r = await requestPinWidget();
              if (!r.supported) toast({ title: "Agrégalo manualmente", body: "Mantén presionada la pantalla de inicio → Widgets → Plata.", tone: "warn" }, 7000);
            }}
          >
            Agregar widget a mi pantalla
          </button>
        ) : (
          <p className="rounded-2xl bg-surface-2 px-4 py-3 text-xs text-muted">El widget está disponible en la app de Android.</p>
        )}
      </div>
    </Section>
  );
}

/** Datos de ejemplo y borrado total (este celular + nube). */
function DataSection() {
  const s = useStore();
  const toast = useUI((u) => u.toast);
  const router = useRouter();
  const { user } = useCloudUser();
  const [mode, setMode] = useState<"data" | "account" | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const run = async () => {
    setBusy(true);
    setMsg("");
    const r = await wipeEverything({ deleteAccount: mode === "account" });
    setBusy(false);
    if (!r.ok) return setMsg(r.message);
    setMode(null);
    setTyped("");
    toast({ title: mode === "account" ? "Cuenta eliminada" : "Todos tus datos fueron borrados", body: r.cloud ? "También se borraron de la nube." : undefined, tone: "success" });
    router.push("/");
  };

  return (
    <>
      <Section title="Datos de ejemplo">
        <div className="card p-4">
          <button
            className="btn-ghost w-full"
            onClick={() => {
              if (user) {
                toast({ title: "Cierra sesión primero", body: "Así los datos de ejemplo no se mezclan con los tuyos en la nube.", tone: "warn" }, 6000);
                return;
              }
              if (confirm("¿Reemplazar lo de este celular con datos de ejemplo?")) s.replaceAll(buildDemoData(), { onboarded: true });
            }}
          >
            Cargar datos de ejemplo
          </button>
          <p className="mt-2 text-xs text-muted">Solo disponible sin sesión de respaldo, para no guardar datos de prueba en tu nube.</p>
        </div>
      </Section>

      <Section title="Borrar datos">
        <div className="card grid gap-3 p-4 text-sm">
          <div>
            <button className="btn-danger w-full" onClick={() => setMode("data")}>
              Borrar todos mis datos
            </button>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Elimina cuentas, movimientos, metas, presupuestos, gastos fijos y categorías {user ? "de este celular y de la nube" : "de este celular"}. {user ? "Tu cuenta de respaldo se mantiene, vacía." : ""}
            </p>
          </div>
          {user && (
            <div className="border-t border-line pt-3">
              <button className="btn-danger w-full" onClick={() => setMode("account")}>
                Eliminar mi cuenta de respaldo
              </button>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">Borra todos tus datos y además tu usuario ({user.email}). No se puede deshacer.</p>
            </div>
          )}
        </div>
      </Section>

      <Sheet
        open={mode !== null}
        onClose={() => {
          if (busy) return;
          setMode(null);
          setTyped("");
          setMsg("");
        }}
        title={mode === "account" ? "Eliminar cuenta" : "Borrar todos los datos"}
        footer={
          <button className="btn w-full bg-neg text-white" disabled={typed.trim().toUpperCase() !== "BORRAR" || busy} onClick={run}>
            {busy ? "Borrando…" : mode === "account" ? "Eliminar cuenta y datos" : "Borrar todo"}
          </button>
        }
      >
        <div className="grid gap-3 text-sm">
          <p className="leading-relaxed text-muted">
            Se borrará <b className="text-ink">todo</b>: cuentas, movimientos, metas, presupuestos, gastos fijos, deudas, inversiones y categorías
            {user ? <> de este celular <b className="text-ink">y de la nube</b></> : " de este celular"}
            {mode === "account" ? ", y tu usuario de respaldo" : ""}. Esta acción no se puede deshacer.
          </p>
          <p className="text-muted">Si quieres conservar una copia, descarga antes el respaldo (más arriba, en “Tus datos”).</p>
          <label className="label mb-0" htmlFor="confirm-wipe">
            Escribe <b className="text-ink">BORRAR</b> para confirmar
          </label>
          <input id="confirm-wipe" className="input" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="BORRAR" />
          {msg && <p className="rounded-xl bg-neg/10 px-4 py-3 text-neg">{msg}</p>}
        </div>
      </Sheet>
    </>
  );
}
