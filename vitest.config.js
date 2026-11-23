import { defineConfig } from 'vitest/config';

// Suite de authz do painel da clínica (H-2). Testes hermeticos: mockam a camada
// de serviço/DB e exercitam apenas os guards de role + a lógica de bind/redação
// dos controllers. Não tocam Postgres nem rede.
export default defineConfig({
  test: {
    // A porta fiscal (src/fiscal) guarda os testes ao lado do código; sem esta
    // linha eles nunca rodariam no CI que barra o deploy.
    include: ['src/api/__tests__/**/*.test.js', 'src/fiscal/__tests__/**/*.test.js'],
    environment: 'node',
    globals: false,
  },
});
