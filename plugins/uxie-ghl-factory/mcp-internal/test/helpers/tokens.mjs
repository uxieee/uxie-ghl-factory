// Made-up tokens, put together here so that no scanner takes this file for a leak.
const run = (n, letters = 'aB3dE6gH') => letters.repeat(Math.ceil(n / letters.length)).slice(0, n);
export const TOKENS = {
  'pit-': `pit-${'0a1b2c3d-0a1b-4c3d-8e4f-0a1b2c3d4e5f'}`, 'sk-proj-': `sk-${'proj-'}${run(40)}`, 'sk-ant-': `sk-${'ant-'}api03-${run(40)}`, whsec_: `whsec${'_'}${run(32)}`, github_pat_: `github${'_pat_'}${run(40)}`,
  'SG.': `SG${'.'}${run(22)}.${run(43)}`, AKIA: `AK${'IA'}${run(16, 'QW3RT5YU')}`, 'AMf-': `AMf${'-'}${run(60, 'vB_x-9Zq')}`, sk_live_: `sk${'_live_'}${run(24)}`, rk_test_: `rk${'_test_'}${run(24)}`, ghp_: `gh${'p_'}${run(36)}`, 'xoxb-': `xox${'b-'}${run(24, '12345678')}`,
};
export { run };
