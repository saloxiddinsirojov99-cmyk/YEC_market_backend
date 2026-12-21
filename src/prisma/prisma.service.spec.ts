import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildPoolConfig, loadDatabaseCaCertificate } from './prisma.service';

describe('Prisma pool TLS configuration', () => {
  const aivenUrl =
    'postgresql://user:pass@yec-db.aivencloud.com:12345/defaultdb?sslmode=require';
  const pem = '-----BEGIN CERTIFICATE-----\nMIIBexample\n-----END CERTIFICATE-----';
  let dir: string;
  let caPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yec-ca-'));
    caPath = join(dir, 'aiven-ca.pem');
    writeFileSync(caPath, pem);
    delete process.env.DATABASE_CA_CERT_PATH;
    delete process.env.AIVEN_CA_CERT_PATH;
  });

  afterEach(() => {
    delete process.env.DATABASE_CA_CERT_PATH;
    delete process.env.AIVEN_CA_CERT_PATH;
  });

  it('uses the CA certificate with full verification and drops sslmode', () => {
    process.env.DATABASE_CA_CERT_PATH = caPath;

    const config = buildPoolConfig(aivenUrl, 10);

    expect(config.ssl).toEqual({ ca: pem, rejectUnauthorized: true });
    expect(String(config.connectionString)).not.toContain('sslmode');
  });

  it('keeps certificate verification enabled for Aiven without a CA', () => {
    process.env.DATABASE_CA_CERT_PATH = join(dir, 'missing.pem');

    const config = buildPoolConfig(aivenUrl, 10);

    expect(config.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('returns null when no certificate file can be read', () => {
    process.env.DATABASE_CA_CERT_PATH = join(dir, 'missing.pem');
    expect(loadDatabaseCaCertificate()).toBeNull();
  });
});
