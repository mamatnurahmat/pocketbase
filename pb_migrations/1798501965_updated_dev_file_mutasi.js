/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("dev_file_mutasi_collection_id")

  // update collection data
  unmarshal({
    "createRule": "@request.auth.id != ''"
  }, collection)

  // add field
  collection.fields.addAt(1, new Field({
    "autogeneratePattern": "",
    "help": "",
    "hidden": false,
    "id": "text1354280561",
    "max": 0,
    "min": 0,
    "name": "nama_file",
    "pattern": "",
    "presentable": false,
    "primaryKey": false,
    "required": true,
    "system": false,
    "type": "text"
  }))

  // add field
  collection.fields.addAt(2, new Field({
    "help": "",
    "hidden": false,
    "id": "file565400853",
    "maxSelect": 1,
    "maxSize": 20971520,
    "mimeTypes": [
      "application/pdf"
    ],
    "name": "file_pdf",
    "presentable": false,
    "protected": false,
    "required": true,
    "system": false,
    "thumbs": [],
    "type": "file"
  }))

  // add field
  collection.fields.addAt(3, new Field({
    "help": "",
    "hidden": false,
    "id": "date49191567",
    "max": "",
    "min": "",
    "name": "periode_awal",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "date"
  }))

  // add field
  collection.fields.addAt(4, new Field({
    "help": "",
    "hidden": false,
    "id": "date2036705371",
    "max": "",
    "min": "",
    "name": "periode_akhir",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "date"
  }))

  // add field
  collection.fields.addAt(5, new Field({
    "help": "",
    "hidden": false,
    "id": "number3832963771",
    "max": null,
    "min": null,
    "name": "saldo_awal",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(6, new Field({
    "help": "",
    "hidden": false,
    "id": "number1480049686",
    "max": null,
    "min": null,
    "name": "saldo_akhir",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(7, new Field({
    "help": "",
    "hidden": false,
    "id": "number1638629914",
    "max": null,
    "min": null,
    "name": "total_debet",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(8, new Field({
    "help": "",
    "hidden": false,
    "id": "number948359045",
    "max": null,
    "min": null,
    "name": "total_kredit",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(9, new Field({
    "help": "",
    "hidden": false,
    "id": "number3205562095",
    "max": null,
    "min": null,
    "name": "jumlah_transaksi",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(10, new Field({
    "cascadeDelete": false,
    "collectionId": "_pb_users_auth_",
    "help": "",
    "hidden": false,
    "id": "relation3823579430",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "uploaded_by",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(11, new Field({
    "autogeneratePattern": "",
    "help": "",
    "hidden": false,
    "id": "text3994068835",
    "max": 0,
    "min": 0,
    "name": "bulan",
    "pattern": "",
    "presentable": false,
    "primaryKey": false,
    "required": false,
    "system": false,
    "type": "text"
  }))

  // add field
  collection.fields.addAt(12, new Field({
    "hidden": false,
    "id": "autodate2990389176",
    "name": "created",
    "onCreate": true,
    "onUpdate": false,
    "presentable": false,
    "system": false,
    "type": "autodate"
  }))

  // add field
  collection.fields.addAt(13, new Field({
    "hidden": false,
    "id": "autodate3332085495",
    "name": "updated",
    "onCreate": true,
    "onUpdate": true,
    "presentable": false,
    "system": false,
    "type": "autodate"
  }))

  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("dev_file_mutasi_collection_id")

  // update collection data
  unmarshal({
    "createRule": null
  }, collection)

  // remove field
  collection.fields.removeById("text1354280561")

  // remove field
  collection.fields.removeById("file565400853")

  // remove field
  collection.fields.removeById("date49191567")

  // remove field
  collection.fields.removeById("date2036705371")

  // remove field
  collection.fields.removeById("number3832963771")

  // remove field
  collection.fields.removeById("number1480049686")

  // remove field
  collection.fields.removeById("number1638629914")

  // remove field
  collection.fields.removeById("number948359045")

  // remove field
  collection.fields.removeById("number3205562095")

  // remove field
  collection.fields.removeById("relation3823579430")

  // remove field
  collection.fields.removeById("text3994068835")

  // remove field
  collection.fields.removeById("autodate2990389176")

  // remove field
  collection.fields.removeById("autodate3332085495")

  return app.save(collection)
})
