"use client";

import { getSupabase } from "./supabase";
import { TABLE, pauseSync, resumeSync } from "./engine";
import { useStore } from "../store/store";
import { seedCategories } from "../domain/defaults";
import { discardWidgetQueue } from "../native/widget";

// Orden que respeta las claves foráneas (los movimientos antes que las cuentas).
const DELETE_ORDER = ["alerts", "contributions", "rules", "transactions", "recurring", "budgets", "goals", "categories", "accounts"] as const;

export type WipeResult = { ok: true; cloud: boolean } | { ok: false; message: string };

/**
 * Borra TODOS los datos: en la nube (si hay sesión) y en este celular.
 * Con `deleteAccount` también elimina el usuario de respaldo y cierra la sesión.
 * Primero la nube: si falla, no se toca nada local para poder reintentar.
 */
export async function wipeEverything({ deleteAccount = false } = {}): Promise<WipeResult> {
  await pauseSync();
  try {
    const sb = getSupabase();
    let cloud = false;
    if (sb) {
      const { data } = await sb.auth.getSession();
      const userId = data.session?.user.id;
      if (userId) {
        if (!navigator.onLine) return { ok: false, message: "Necesitas conexión a internet para borrar también lo guardado en la nube." };
        const rpc = await sb.rpc(deleteAccount ? "delete_my_account" : "delete_my_data");
        if (rpc.error) {
          // Sin la función del servidor (migración 0007 no ejecutada): borrado tabla por tabla.
          if (deleteAccount) return { ok: false, message: "Para eliminar la cuenta falta actualizar la base de datos (migración 0007)." };
          for (const c of DELETE_ORDER) {
            if (c === "accounts") await sb.from(TABLE.accounts).update({ linked_account_id: null }).eq("user_id", userId);
            const { error } = await sb.from(TABLE[c]).delete().eq("user_id", userId);
            if (error) return { ok: false, message: `No se pudo borrar en la nube: ${error.message}` };
          }
        }
        cloud = true;
        if (deleteAccount) await sb.auth.signOut();
      }
    }

    await discardWidgetQueue();
    const st = useStore.getState();
    st.replaceAll(
      { accounts: [], categories: seedCategories(), transactions: [], budgets: [], goals: [], contributions: [], rules: [], alerts: [], recurring: [] },
      { onboarded: false, displayName: "", defaultAccountId: null, lastAccountId: null, widgetFavorites: [], hideAmounts: false },
    );
    // Tras borrar la cuenta no hay nada que subir; si se conservó, solo subirán las categorías iniciales.
    if (deleteAccount || !cloud) useStore.getState().ackOutbox(useStore.getState().outbox);
    return { ok: true, cloud };
  } finally {
    resumeSync();
  }
}
