/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("pbc_1290413222")

  // update collection data
  unmarshal({
    "createRule": "@request.auth.id != ''",
    "deleteRule": "@request.auth.id != '' && (warga.pengurus = true || warga.user = @request.auth.id)",
    "listRule": "@request.auth.id != '' && (warga.pengurus = true || warga.user = @request.auth.id)",
    "updateRule": "@request.auth.id != '' && (warga.pengurus = true || warga.user = @request.auth.id)",
    "viewRule": "@request.auth.id != '' && (warga.pengurus = true || warga.user = @request.auth.id)"
  }, collection)

  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("pbc_1290413222")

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
