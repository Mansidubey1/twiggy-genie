import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/env.js';

export interface DbRunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

class AppDatabase {
  private db: DatabaseSync | null = null;
  private dbPath: string = '';

  public resolveSqlitePath(urlOrPath?: string): string {
    const raw = urlOrPath ?? config.databaseUrl;
    if (raw.startsWith('sqlite:')) {
      const stripped = raw.slice('sqlite:'.length);
      if (stripped === ':memory:') return ':memory:';
      return path.resolve(process.cwd(), stripped);
    }
    if (raw === ':memory:') return ':memory:';
    if (raw.startsWith('postgres://') || raw.startsWith('postgresql://')) {
      throw new Error(
        'PostgreSQL DATABASE_URL detected. See src/db/postgres.sql and README.md for Postgres deployment instructions, or use sqlite:./data/twiggy.db for the built-in Node SQLite engine.'
      );
    }
    return path.resolve(process.cwd(), raw);
  }

  public init(overridePath?: string): DatabaseSync {
    if (!overridePath && this.db) {
      return this.db;
    }
    const targetPath = this.resolveSqlitePath(overridePath);
    if (this.db && this.dbPath === targetPath) {
      return this.db;
    }
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close error on re-init
      }
    }
    if (targetPath !== ':memory:') {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
    const db = new DatabaseSync(targetPath);
    db.exec('PRAGMA foreign_keys = ON;');
    if (targetPath !== ':memory:') {
      db.exec('PRAGMA journal_mode = WAL;');
    }
    db.exec('PRAGMA busy_timeout = 5000;');
    this.db = db;
    this.dbPath = targetPath;
    return db;
  }

  public get connection(): DatabaseSync {
    if (!this.db) {
      return this.init();
    }
    return this.db;
  }

  public close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.dbPath = '';
    }
  }

  public transaction<T>(fn: () => T): T {
    const db = this.connection;
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }
}

export const appDb = new AppDatabase();
