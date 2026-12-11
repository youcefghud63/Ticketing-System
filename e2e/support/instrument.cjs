// Observe real SQL and pin application calendar time in dedicated test processes.
const { appendFileSync } = require("node:fs");

if (process.env.ORBIT_TEST_SQL_LOG) {
  const Database = require("better-sqlite3");
  const prepare = Database.prototype.prepare;
  Database.prototype.prepare = function (sql, ...args) {
    appendFileSync(process.env.ORBIT_TEST_SQL_LOG, JSON.stringify(sql) + "\n");
    return prepare.call(this, sql, ...args);
  };
}

if (process.env.ORBIT_TEST_NOW) {
  const frozen = Date.parse(process.env.ORBIT_TEST_NOW);
  const RealDate = Date;
  global.Date = new Proxy(RealDate, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : [frozen], newTarget);
    },
    apply() { return new RealDate(frozen).toString(); },
    get(target, name, receiver) {
      return name === "now" ? () => frozen : Reflect.get(target, name, receiver);
    }
  });
}
