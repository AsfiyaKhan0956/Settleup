
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const backfillCommand = [
  "--import",
  "tsx",
  "scripts/backfill-group-financial-ledger.ts",
];

test(
  "legacy financial backfill preserves sources, marks item paise unavailable, and is retryable",
  () => {
    const temp = fs.mkdtempSync(
      path.join(os.tmpdir(), "settleup-finance-backfill-")
    );
    const databasePath = path.join(temp, "fixture.db");
    const db = new Database(databasePath);

    try {
      for (const file of [
        "0001_initial_schema.sql",
        "0002_guest_identity.sql",
        "0003_email_invite_delivery.sql",
        "0004_item_payers_and_categories.sql",
        "0005_invitation_events.sql",
      ]) {
        db.exec(
          fs.readFileSync(path.join(root, "migrations", file), "utf8")
        );
      }

      db.prepare(
        "INSERT INTO users(id,full_name,email,password_hash) VALUES (1,'Member','member@test','hash'),(2,'Second','second@test','hash')"
      ).run();

      db.prepare(
        "INSERT INTO groups(id,name,created_by) VALUES (1,'Fixture',1)"
      ).run();

      db.prepare(
        "INSERT INTO group_members(group_id,user_id,role) VALUES (1,1,'admin'),(1,2,'member')"
      ).run();

      db.prepare(
        "INSERT INTO invitations(id,group_id,invited_by,token,expires_at) VALUES (1,1,1,'fixture-token',datetime('now','+1 day'))"
      ).run();

      db.prepare(
        "INSERT INTO guest_sessions(id,token_hash,invitation_id,group_id,expires_at) VALUES (1,'session-hash',1,1,datetime('now','+1 day'))"
      ).run();

      db.prepare(
        "INSERT INTO guest_members(id,group_id,source_session_id,display_name) VALUES (1,1,1,'Guest')"
      ).run();

      db.prepare(`
        INSERT INTO expenses(
          id,group_id,paid_by_user_id,created_by_user_id,title,
          split_method,subtotal_paise,total_paise,expense_date
        )
        VALUES (
          1,1,1,1,'Historical item','itemized',101,101,'2026-01-01'
        )
      `).run();

      db.prepare(
        "INSERT INTO expense_items(id,expense_id,name,unit_price_paise,quantity,total_paise) VALUES (1,1,'Tea',101,1,101)"
      ).run();

      db.prepare(
        "INSERT INTO expense_splits(id,expense_id,user_id,owed_paise,item_subtotal_paise,shared_charges_paise) VALUES (1,1,2,101,101,0)"
      ).run();

      db.prepare(
        "INSERT INTO item_consumers(id,item_id,user_id,share_weight) VALUES (1,1,2,1)"
      ).run();

      db.prepare(
        "INSERT INTO expense_item_payers(item_id,paid_by_user_id) VALUES (1,1)"
      ).run();

      db.prepare(`
        INSERT INTO settlements(
          id,group_id,payer_user_id,receiver_user_id,amount_paise,
          payment_method,reference_code,upi_uri,status,created_by,confirmed_at
        )
        VALUES (
          1,1,2,1,50,'UPI','old-ref',
          'upi://pay?pa=recipient@upi&am=0.50',
          'confirmed',2,'2026-01-02T00:00:00Z'
        )
      `).run();

      db.close();

      const env = {
        ...process.env,
        DB_PATH: databasePath,
        NODE_ENV: "test",
        ALLOW_LOCAL_FINANCE_BACKFILL: "true",
        GROUP_ID: "1",
        SEED_DEMO_DATA: "false",
      };

      const first = execFileSync(process.execPath, backfillCommand, {
        cwd: root,
        env,
        encoding: "utf8",
      });

      const second = execFileSync(process.execPath, backfillCommand, {
        cwd: root,
        env,
        encoding: "utf8",
      });

      assert.match(first, /"checksum"/);
      assert.match(second, /"mappings"/);

      const check = new Database(databasePath, { readonly: true });

      try {
        assert.equal(
          (check.prepare("SELECT COUNT(*) n FROM expenses").get() as any).n,
          1
        );

        assert.equal(
          (
            check
              .prepare(
                "SELECT COUNT(*) n FROM group_financial_expenses WHERE source_legacy_expense_id=1"
              )
              .get() as any
          ).n,
          1
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT owed_paise FROM group_financial_expense_shares WHERE source_legacy_split_id=1"
            )
            .get(),
          { owed_paise: 101 }
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT allocated_paise,allocation_status FROM group_financial_item_consumers WHERE source_legacy_consumer_id=1"
            )
            .get(),
          {
            allocated_paise: null,
            allocation_status: "legacy_not_recorded",
          }
        );

        assert.equal(
          (
            check
              .prepare(
                "SELECT COUNT(*) n FROM group_financial_settlements WHERE source_legacy_settlement_id=1 AND status='confirmed'"
              )
              .get() as any
          ).n,
          1
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT source_legacy_upi_uri FROM group_financial_settlement_legacy_details WHERE source_legacy_settlement_id=1"
            )
            .get(),
          {
            source_legacy_upi_uri:
              "upi://pay?pa=recipient@upi&am=0.50",
          }
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT status FROM group_finance_backfill_state WHERE group_id=1"
            )
            .get(),
          { status: "ready" }
        );

        assert.equal(check.prepare("PRAGMA foreign_key_check").all().length, 0);
      } finally {
        check.close();
      }
    } finally {
      try {
        db.close();
      } catch {
        // The database was already closed before running the child process.
      }

      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
);

test(
  "local SQLite backfill commits a blocked state for an uncertain legacy journal without rewriting it",
  async () => {
    const temp = fs.mkdtempSync(
      path.join(os.tmpdir(), "settleup-uncertain-backfill-")
    );
    const databasePath = path.join(temp, "uncertain.sqlite");

    const prior = {
      DB_PATH: process.env.DB_PATH,
      NODE_ENV: process.env.NODE_ENV,
      SEED_DEMO_DATA: process.env.SEED_DEMO_DATA,
    };

    try {
      process.env.DB_PATH = databasePath;
      process.env.NODE_ENV = "test";
      process.env.SEED_DEMO_DATA = "false";

      const { db, initializeDatabase } = await import("../server/db.ts");

      initializeDatabase();

      db.prepare(
        "INSERT INTO users(id,full_name,email,password_hash) VALUES(1,'Admin','admin@uncertain.test','hash')"
      ).run();

      db.prepare(
        "INSERT INTO groups(id,name,created_by) VALUES(1,'Uncertain journal',1)"
      ).run();

      db.prepare(
        "INSERT INTO group_members(group_id,user_id,role) VALUES(1,1,'admin')"
      ).run();

      db.prepare(
        "INSERT INTO group_finance_write_control(group_id,phase) VALUES(1,'legacy')"
      ).run();

      db.prepare(`
        INSERT INTO group_legacy_financial_operations(
          group_id,actor_user_id,idempotency_key,request_hash,operation_type
        )
        VALUES(
          1,1,'sqlite-uncertain-operation','unknown','expense_create'
        )
      `).run();

      db.close();

      const env = {
        ...process.env,
        DB_PATH: databasePath,
        NODE_ENV: "test",
        ALLOW_LOCAL_FINANCE_BACKFILL: "true",
        GROUP_ID: "1",
        SEED_DEMO_DATA: "false",
      };

      // The backfill is expected to exit unsuccessfully because the journal
      // contains an operation whose completion cannot be established.
      assert.throws(
        () =>
          execFileSync(process.execPath, backfillCommand, {
            cwd: root,
            env,
            encoding: "utf8",
            stdio: "pipe",
          }),
        (error: any) => {
          assert.notEqual(
            error.status,
            0,
            "Expected the backfill process to exit unsuccessfully"
          );

          return true;
        }
      );

      const check = new Database(databasePath, { readonly: true });

      try {
        assert.deepEqual(
          check
            .prepare(
              "SELECT phase,block_reason FROM group_finance_write_control WHERE group_id=1"
            )
            .get(),
          {
            phase: "blocked",
            block_reason: "uncertain_legacy_operation",
          }
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT completed_at,result_json FROM group_legacy_financial_operations WHERE id=1"
            )
            .get(),
          {
            completed_at: null,
            result_json: null,
          }
        );

        assert.deepEqual(
          check
            .prepare(
              "SELECT status,error_code FROM group_finance_backfill_state WHERE group_id=1"
            )
            .get(),
          {
            status: "blocked",
            error_code: "uncertain_legacy_operation",
          }
        );

        assert.equal(
          (
            check
              .prepare("SELECT COUNT(*) n FROM group_financial_expenses")
              .get() as any
          ).n,
          0
        );
      } finally {
        check.close();
      }
    } finally {
      try {
        const { db } = await import("../server/db.ts");
        if (db.open) db.close();
      } catch {
        // The database may already be closed.
      }

      if (prior.DB_PATH === undefined) {
        delete process.env.DB_PATH;
      } else {
        process.env.DB_PATH = prior.DB_PATH;
      }

      if (prior.NODE_ENV === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prior.NODE_ENV;
      }

      if (prior.SEED_DEMO_DATA === undefined) {
        delete process.env.SEED_DEMO_DATA;
      } else {
        process.env.SEED_DEMO_DATA = prior.SEED_DEMO_DATA;
      }

      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
);
