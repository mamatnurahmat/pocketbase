/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
 const names = ["file_mutasi", "mutasi", "report", "rekon"];
 for (const name of names) {
  let source; try { source = app.findCollectionByNameOrId(name); } catch (_) { continue; }
  const devName = "dev_" + name;
  try { app.findCollectionByNameOrId(devName); continue; } catch (_) {}
  const fields = JSON.parse(JSON.stringify(source.fields));
  const clone = new Collection({ id: "dev_" + source.id, name: devName, type: source.type, listRule: source.listRule, viewRule: source.viewRule, createRule: source.createRule, updateRule: source.updateRule, deleteRule: source.deleteRule, fields: fields, indexes: [], system: false });
  app.save(clone);
  console.log("CREATED " + devName);
 }
}, (app) => {
 for (const name of ["dev_rekon", "dev_report", "dev_mutasi", "dev_file_mutasi"]) { try { app.delete(app.findCollectionByNameOrId(name)); } catch (_) {} }
});
