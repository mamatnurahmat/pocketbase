/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("dev_rekon_collection_id")

  // add field
  collection.fields.addAt(1, new Field({
    "cascadeDelete": false,
    "collectionId": "dev_mutasi_collection_id",
    "help": "",
    "hidden": false,
    "id": "relation2846799757",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "mutasi",
    "presentable": false,
    "required": true,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(2, new Field({
    "cascadeDelete": false,
    "collectionId": "pbc_1704023057",
    "help": "",
    "hidden": false,
    "id": "relation3153553484",
    "maxSelect": 999,
    "minSelect": 0,
    "name": "tagihan",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(3, new Field({
    "cascadeDelete": false,
    "collectionId": "warga_collection_id",
    "help": "",
    "hidden": false,
    "id": "relation1228294964",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "warga",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(4, new Field({
    "help": "",
    "hidden": false,
    "id": "select2063623452",
    "maxSelect": 0,
    "name": "status",
    "presentable": false,
    "required": true,
    "system": false,
    "type": "select",
    "values": [
      "COCOK",
      "TIDAK_COCOK",
      "BELUM_ADA_TAGIHAN"
    ]
  }))

  // add field
  collection.fields.addAt(5, new Field({
    "autogeneratePattern": "",
    "help": "",
    "hidden": false,
    "id": "text2413303337",
    "max": 0,
    "min": 0,
    "name": "keterangan",
    "pattern": "",
    "presentable": false,
    "primaryKey": false,
    "required": false,
    "system": false,
    "type": "text"
  }))

  // add field
  collection.fields.addAt(6, new Field({
    "help": "",
    "hidden": false,
    "id": "number196139349",
    "max": null,
    "min": null,
    "name": "no_urut",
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
    "id": "date3006168124",
    "max": "",
    "min": "",
    "name": "tanggal_posting",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "date"
  }))

  // add field
  collection.fields.addAt(8, new Field({
    "help": "",
    "hidden": false,
    "id": "number1395991407",
    "max": null,
    "min": null,
    "name": "mutasi_debet",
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
    "id": "number417059991",
    "max": null,
    "min": null,
    "name": "mutasi_kredit",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(10, new Field({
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
  collection.fields.addAt(11, new Field({
    "cascadeDelete": false,
    "collectionId": "dev_file_mutasi_collection_id",
    "help": "",
    "hidden": false,
    "id": "relation297374002",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "file_mutasi",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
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
  const collection = app.findCollectionByNameOrId("dev_rekon_collection_id")

  // remove field
  collection.fields.removeById("relation2846799757")

  // remove field
  collection.fields.removeById("relation3153553484")

  // remove field
  collection.fields.removeById("relation1228294964")

  // remove field
  collection.fields.removeById("select2063623452")

  // remove field
  collection.fields.removeById("text2413303337")

  // remove field
  collection.fields.removeById("number196139349")

  // remove field
  collection.fields.removeById("date3006168124")

  // remove field
  collection.fields.removeById("number1395991407")

  // remove field
  collection.fields.removeById("number417059991")

  // remove field
  collection.fields.removeById("number1480049686")

  // remove field
  collection.fields.removeById("relation297374002")

  // remove field
  collection.fields.removeById("autodate2990389176")

  // remove field
  collection.fields.removeById("autodate3332085495")

  return app.save(collection)
})
