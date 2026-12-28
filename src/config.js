export const LAUNCH_CONFIG = {
  polarOrgId: '',
  polarBenefitId: '',
  polarCheckoutUrl: '',
  mercadoPagoUrl: '',
  websiteUrl: 'https://tlonaiagent-maker.github.io/geo-seo-audit/',
  supportEmail: 'tlonai.agent@gmail.com',
};

const PLACEHOLDER_RE = /<[^<>]+>/;

export function resolveConfiguredValue(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || PLACEHOLDER_RE.test(trimmed)) {
    return '';
  }
  return trimmed;
}

export function resolvePolarOrgId(explicitOrgId, env = process.env, launchConfig = LAUNCH_CONFIG) {
  return (
    resolveConfiguredValue(explicitOrgId) ||
    resolveConfiguredValue(env?.POLAR_ORG_ID) ||
    resolveConfiguredValue(launchConfig?.polarOrgId)
  );
}

export function resolvePolarBenefitId(explicitBenefitId, env = process.env, launchConfig = LAUNCH_CONFIG) {
  return (
    resolveConfiguredValue(explicitBenefitId) ||
    resolveConfiguredValue(env?.POLAR_BENEFIT_ID) ||
    resolveConfiguredValue(launchConfig?.polarBenefitId)
  );
}

export function getConfiguredLaunchLinks(launchConfig = LAUNCH_CONFIG) {
  return {
    polarCheckoutUrl: resolveConfiguredValue(launchConfig?.polarCheckoutUrl),
    mercadoPagoUrl: resolveConfiguredValue(launchConfig?.mercadoPagoUrl),
    websiteUrl: resolveConfiguredValue(launchConfig?.websiteUrl),
    supportEmail: resolveConfiguredValue(launchConfig?.supportEmail),
  };
}
