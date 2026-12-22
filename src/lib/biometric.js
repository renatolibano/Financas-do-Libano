// Bloqueio por biometria (impressão digital/rosto) no app Android. No site/PWA não faz nada (isNative = false).
// Usa o próprio PIN/padrão do celular como alternativa quando a biometria falha (allowDeviceCredential).
import { isNative } from "./native";

let plugin = null;
async function load() {
  if (!plugin) plugin = (await import("@aparajita/capacitor-biometric-auth")).BiometricAuth;
  return plugin;
}

// { available, reason } — available só é true no app Android com biometria ou bloqueio de tela configurado.
export async function biometricStatus() {
  if (!isNative) return { available: false, reason: "O bloqueio por biometria só existe no app Android (APK)." };
  try {
    const info = await (await load()).checkBiometry();
    if (info.isAvailable || info.deviceIsSecure) return { available: true, reason: "" };
    return { available: false, reason: "Configure uma biometria ou um bloqueio de tela (PIN/padrão) nas configurações do Android antes de ativar." };
  } catch (e) {
    return { available: false, reason: "Não consegui verificar a biometria deste aparelho." };
  }
}

// { ok } | { ok:false, canceled, message }
export async function authenticateBiometric(reason = "Confirme que é você para abrir o Libano") {
  try {
    await (await load()).authenticate({
      reason, cancelTitle: "Cancelar", allowDeviceCredential: true,
      androidTitle: "Libano", androidSubtitle: reason, androidConfirmationRequired: false,
    });
    return { ok: true };
  } catch (e) {
    const code = e?.code || "";
    const canceled = ["userCancel", "appCancel", "systemCancel", "userFallback"].includes(code);
    return { ok: false, canceled, message: e?.message || "Não foi possível autenticar." };
  }
}
