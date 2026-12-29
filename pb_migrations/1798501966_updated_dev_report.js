/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const collection = app.findCollectionByNameOrId("dev_report_collection_id")

  // update collection data
  unmarshal({
    "listRule": "@request.auth.id != ''",
    "updateRule": "@request.auth.id != ''"
  }, collection)

  // add field
  collection.fields.addAt(1, new Field({
    "help": "",
    "hidden": false,
    "id": "date3010091807",
    "max": "",
    "min": "",
    "name": "tanggal",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "date"
  }))

  // add field
  collection.fields.addAt(2, new Field({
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
    "required": true,
    "system": false,
    "type": "text"
  }))

  // add field
  collection.fields.addAt(3, new Field({
    "help": "",
    "hidden": false,
    "id": "number2732135464",
    "max": null,
    "min": null,
    "name": "debet",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(4, new Field({
    "help": "",
    "hidden": false,
    "id": "number4036160659",
    "max": null,
    "min": null,
    "name": "kredit",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(5, new Field({
    "help": "",
    "hidden": false,
    "id": "number1721441610",
    "max": null,
    "min": null,
    "name": "saldo",
    "onlyInt": false,
    "presentable": false,
    "required": false,
    "system": false,
    "type": "number"
  }))

  // add field
  collection.fields.addAt(6, new Field({
    "cascadeDelete": false,
    "collectionId": "dev_mutasi_collection_id",
    "help": "",
    "hidden": false,
    "id": "relation2846799757",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "mutasi",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(7, new Field({
    "cascadeDelete": false,
    "collectionId": "pbc_1704023057",
    "help": "",
    "hidden": false,
    "id": "relation3153553484",
    "maxSelect": 1,
    "minSelect": 0,
    "name": "tagihan",
    "presentable": false,
    "required": false,
    "system": false,
    "type": "relation"
  }))

  // add field
  collection.fields.addAt(8, new Field({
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
  collection.fields.addAt(9, new Field({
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
  const collection = app.findCollectionByNameOrId("dev_report_collection_id")

  // update collection data
  unmarshal({
    "listRule": null,
    "updateRule": null
  }, collection)

  // remove field
  collection.fields.removeById("date3010091807")

  // remove field
  collection.fields.removeById("text2413303337")

  // remove field
  collection.fields.removeById("number2732135464")

  // remove field
  collection.fields.removeById("number4036160659")

  // remove field
  collection.fields.removeById("number1721441610")

  // remove field
  collection.fields.removeById("relation2846799757")

  // remove field
  collection.fields.removeById("relation3153553484")

  // remove field
  collection.fields.removeById("autodate2990389176")

  // remove field
  collection.fields.removeById("autodate3332085495")

  return app.save(collection)
})
