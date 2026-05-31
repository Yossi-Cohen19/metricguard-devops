"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

const COOKIE = "mg-demo-mode";

export async function setDemoMode(enabled: boolean): Promise<{ enabled: boolean }> {
  const store = await cookies();
  store.set({
    name: COOKIE,
    value: enabled ? "1" : "0",
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  revalidatePath("/overview");
  return { enabled };
}

export async function readDemoModeCookie(): Promise<boolean> {
  const store = await cookies();
  return store.get(COOKIE)?.value === "1";
}
