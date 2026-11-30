process.env.NODE_ENV = 'production';
process.env.SERVE_DASHBOARD = '1';
process.env.PORT ||= '3000';
await import('../artifacts/api-server/dist/index.mjs');
