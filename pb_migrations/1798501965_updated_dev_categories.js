/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("pbc_2310358727")

  // update collection data
  unmarshal({
    "createRule": "@request.auth.collectionName = '_superusers'",
    "deleteRule": "@request.auth.collectionName = '_superusers'",
    "listRule": "@request.auth.id != ''",
    "updateRule": "@request.auth.collectionName = '_superusers'",
    "viewRule": "@request.auth.id != ''"
  }, collection)

  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("pbc_2310358727")

  // update collection data
  unmarshal({
    "createRule": null,
    "deleteRule": null,
    "listRule": null,
    "updateRule": null,
    "viewRule": null
  }, collection)

  return app.save(collection)
})
