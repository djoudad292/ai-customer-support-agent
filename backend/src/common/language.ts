export type SupportedLanguage = 'en' | 'fr' | 'es' | 'ar';

export const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  en: 'English',
  fr: 'French',
  es: 'Spanish',
  ar: 'Arabic',
};

const FR_WORDS = [
  'bonjour', 'merci', 'remboursement', 'commande', 'livraison', 'prix',
  'rendez-vous', 'annuler', 'bonsoir', 's il vous plaît', 's\'il vous plaît',
  'je veux', 'je voudrais', 'problème', 'aide',
];
const ES_WORDS = [
  'hola', 'gracias', 'reembolso', 'pedido', 'envío', 'precio', 'cita',
  'cancelar', 'buenos días', 'por favor', 'quiero', 'problema', 'ayuda',
];

/**
 * Best-effort reply language for a guest message: Arabic script wins, then
 * French/Spanish keyword scoring, then the widget's locale hint, else English.
 * Used for the AI language instruction and for the (non-LLM) human-takeover
 * holding reply, so both stay in the customer's language.
 */
export function detectLanguage(text: string, localeHint?: string): SupportedLanguage {
  const t = (text || '').toLowerCase();
  if (/[\u0600-\u06FF\u0750-\u077F]/.test(text || '')) return 'ar';
  const fr = FR_WORDS.filter((w) => t.includes(w)).length;
  const es = ES_WORDS.filter((w) => t.includes(w)).length;
  if (fr !== es) return fr > es ? 'fr' : 'es';
  const hint = (localeHint || '').toLowerCase();
  if (hint.startsWith('fr')) return 'fr';
  if (hint.startsWith('es')) return 'es';
  if (hint.startsWith('ar')) return 'ar';
  return 'en';
}

const TAKEOVER_HOLDING: Record<SupportedLanguage, string> = {
  en: 'Thanks — a human agent has joined this conversation and the AI is paused. They will reply here shortly.',
  fr: 'Merci — un agent humain a rejoint cette conversation et l’IA est en pause. Il vous répondra ici très bientôt.',
  es: 'Gracias — un agente humano se ha unido a esta conversación y la IA está en pausa. Te responderá aquí en breve.',
  ar: 'شكرًا — انضم وكيل بشري إلى هذه المحادثة وتوقف الذكاء الاصطناعي مؤقتًا. سيرد عليك هنا قريبًا.',
};

export function takeoverHoldingReply(code: SupportedLanguage): string {
  return TAKEOVER_HOLDING[code];
}
