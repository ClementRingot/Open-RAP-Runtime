/**
 * `rapt new <src> --template management` (decision D148): the sources of a small sales management
 * application, in standard mode, as a starting point and a demonstration of RAP with Open RAP
 * Runtime — customers, products and sales orders with their items (a draft BO), numbering by number
 * ranges, a status with its actions and criticality, amounts in a currency, value helps, an
 * Overview Page, a print form, seed data. Export to spreadsheet comes with every list (D143).
 *
 * The sources are written with the prefix ZMG, then renamed to the prefix of the project.
 */

import { srvbXml } from "../abapgit.js";

/** The objects of the template, by abapGit file name (relative to the source folder). */
const SOURCES: Record<string, string> = {};
/** The files of Open RAP Runtime outside the source folder (relative to the project). */
const PROJECT: Record<string, string> = {};

const ADMIN_COLUMNS = `  created_by            : abp_creation_user;
  created_at            : abp_creation_tstmpl;
  last_changed_by       : abp_lastchange_user;
  last_changed_at       : abp_lastchange_tstmpl;
  local_last_changed_at : abp_locinst_lastchange_tstmpl;`;

const TABLE_HEADER = (label: string): string => `@EndUserText.label : '${label}'
@AbapCatalog.enhancement.category : #NOT_EXTENSIBLE
@AbapCatalog.tableCategory : #TRANSPARENT
@AbapCatalog.deliveryClass : #A
@AbapCatalog.dataMaintenance : #RESTRICTED`;

const ADMIN_ELEMENTS = `      @EndUserText.label: 'Created By'
      @Semantics.user.createdBy: true
      created_by            as CreatedBy,
      @EndUserText.label: 'Created On'
      @Semantics.systemDateTime.createdAt: true
      created_at            as CreatedAt,
      @EndUserText.label: 'Changed By'
      @Semantics.user.lastChangedBy: true
      last_changed_by       as LastChangedBy,
      @EndUserText.label: 'Changed On'
      @Semantics.systemDateTime.lastChangedAt: true
      last_changed_at       as LastChangedAt,
      @Semantics.systemDateTime.localInstanceLastChangedAt: true
      local_last_changed_at as LocalLastChangedAt`;

const ADMIN_MAPPING = `    CreatedBy          = created_by;
    CreatedAt          = created_at;
    LastChangedBy      = last_changed_by;
    LastChangedAt      = last_changed_at;
    LocalLastChangedAt = local_last_changed_at;`;

const ADMIN_UI = `  @UI.identification: [ { position: 90 } ]
  CreatedBy;

  @UI.identification: [ { position: 91 } ]
  LastChangedAt;

  @UI.hidden: true
  CreatedAt;

  @UI.hidden: true
  LastChangedBy;

  @UI.hidden: true
  LocalLastChangedAt;`;

/** Global authorizations: every activity allowed, to be checked with AUTHORITY-CHECK. */
const GLOBAL_AUTHORIZATIONS = (alias: string, actions: string[] = []): string => `  METHOD get_global_authorizations.
    " every activity is allowed: check the authorizations here (AUTHORITY-CHECK OBJECT …)
    IF requested_authorizations-%create = if_abap_behv=>mk-on.
      result-%create = if_abap_behv=>auth-allowed.
    ENDIF.
    IF requested_authorizations-%update = if_abap_behv=>mk-on.
      result-%update = if_abap_behv=>auth-allowed.
    ENDIF.
    IF requested_authorizations-%delete = if_abap_behv=>mk-on.
      result-%delete = if_abap_behv=>auth-allowed.
    ENDIF.${actions
  .map(
    (a) => `
    IF requested_authorizations-%action-${a} = if_abap_behv=>mk-on.
      result-%action-${a} = if_abap_behv=>auth-allowed.
    ENDIF.`,
  )
  .join("")}
  ENDMETHOD.
  " (${alias})
`;

/** An on-save determination that draws the next number of a number range object. */
const DRAW_NUMBER = (bdef: string, alias: string, field: string, object: string): string => `  METHOD set${field}.
    " the next number of the number range object ${object}, interval 01 (rapt/number-ranges.json;
    " on SAP: the number range object and its interval, maintained in the app Manage Number Range Intervals)
    READ ENTITIES OF ${bdef} IN LOCAL MODE
      ENTITY ${alias}
        FIELDS ( ${field} ) WITH CORRESPONDING #( keys )
      RESULT DATA(instances).

    DELETE instances WHERE ${field} IS NOT INITIAL.
    CHECK instances IS NOT INITIAL.

    DATA updates TYPE TABLE FOR UPDATE ${bdef}\\\\${alias}.
    LOOP AT instances INTO DATA(instance).
      TRY.
          cl_numberrange_runtime=>number_get( EXPORTING nr_range_nr = '01'
                                                        object      = '${object}'
                                              IMPORTING number      = DATA(number) ).
          APPEND VALUE #( %tky = instance-%tky ${field} = CONV #( number ) ) TO updates.
        CATCH cx_number_ranges INTO DATA(error).
          APPEND VALUE #( %tky = instance-%tky
                          %msg = new_message_with_text( severity = if_abap_behv_message=>severity-error
                                                        text     = error->get_text( ) ) ) TO reported-${alias.toLowerCase()}.
      ENDTRY.
    ENDLOOP.

    MODIFY ENTITIES OF ${bdef} IN LOCAL MODE
      ENTITY ${alias}
        UPDATE FIELDS ( ${field} ) WITH updates.
  ENDMETHOD.
`;

// --- Customer -----------------------------------------------------------------------------------

SOURCES["zmg_customer.tabl.astabl"] = `${TABLE_HEADER("Customer")}
define table zmg_customer {
  key client            : abap.clnt not null;
  key customer_uuid     : sysuuid_x16 not null;
  customer_id           : abap.numc(10);
  name                  : abap.char(80);
  street                : abap.char(60);
  postal_code           : abap.char(10);
  city                  : abap.char(40);
  country               : abap.char(3);
  email                 : abap.char(241);
  phone                 : abap.char(30);
${ADMIN_COLUMNS}
}
`;

SOURCES["zmg_r_customer.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Customer'
define root view entity ZMG_R_Customer
  as select from zmg_customer
{
      @EndUserText.label: 'Customer UUID'
  key customer_uuid         as CustomerUUID,
      @EndUserText.label: 'Customer'
      customer_id           as CustomerID,
      @EndUserText.label: 'Name'
      name                  as Name,
      @EndUserText.label: 'Street'
      street                as Street,
      @EndUserText.label: 'Postal Code'
      postal_code           as PostalCode,
      @EndUserText.label: 'City'
      city                  as City,
      @EndUserText.label: 'Country'
      country               as Country,
      @EndUserText.label: 'E-Mail'
      email                 as EMailAddress,
      @EndUserText.label: 'Phone'
      phone                 as PhoneNumber,
${ADMIN_ELEMENTS}
}
`;

SOURCES["zmg_c_customer.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Customer'
@Metadata.allowExtensions: true
@Search.searchable: true
@ObjectModel.semanticKey: [ 'CustomerID' ]
define root view entity ZMG_C_Customer
  provider contract transactional_query
  as projection on ZMG_R_Customer
{
  key CustomerUUID,
      @Search.defaultSearchElement: true
      @ObjectModel.text.element: [ 'Name' ]
      CustomerID,
      @Search.defaultSearchElement: true
      Name,
      Street,
      PostalCode,
      @Search.defaultSearchElement: true
      City,
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_Country', element: 'Country' } } ]
      Country,
      EMailAddress,
      PhoneNumber,
      CreatedBy,
      CreatedAt,
      LastChangedBy,
      LastChangedAt,
      LocalLastChangedAt
}
`;

SOURCES["zmg_c_customer.ddlx.asddlxs"] = `@Metadata.layer: #CORE
@UI.headerInfo: {
  typeName: 'Customer',
  typeNamePlural: 'Customers',
  title: { type: #STANDARD, value: 'Name' },
  description: { type: #STANDARD, value: 'CustomerID' }
}
@UI.presentationVariant: [ { sortOrder: [ { by: 'CustomerID', direction: #ASC } ] } ]
annotate entity ZMG_C_Customer with
{
  @UI.facet: [ { id: 'Customer', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: 'Customer', position: 10 },
               { id: 'Address', purpose: #STANDARD, type: #FIELDGROUP_REFERENCE, targetQualifier: 'Address', label: 'Address', position: 20 } ]
  @UI.hidden: true
  CustomerUUID;

  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ],
         selectionField: [ { position: 10 } ] }
  @UI.textArrangement: #TEXT_SEPARATE
  CustomerID;

  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],
         identification: [ { position: 20 } ] }
  Name;

  @UI.fieldGroup: [ { qualifier: 'Address', position: 10 } ]
  Street;

  @UI.fieldGroup: [ { qualifier: 'Address', position: 20 } ]
  PostalCode;

  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],
         fieldGroup:     [ { qualifier: 'Address', position: 30 } ],
         selectionField: [ { position: 20 } ] }
  City;

  @UI: { lineItem:       [ { position: 40, importance: #MEDIUM } ],
         fieldGroup:     [ { qualifier: 'Address', position: 40 } ],
         selectionField: [ { position: 30 } ] }
  Country;

  @UI: { lineItem:       [ { position: 50, importance: #LOW } ],
         identification: [ { position: 30 } ] }
  EMailAddress;

  @UI.identification: [ { position: 40 } ]
  PhoneNumber;

${ADMIN_UI}
}
`;

SOURCES["zmg_r_customer.bdef.asbdef"] = `managed implementation in class zbp_mg_r_customer unique;
strict ( 2 );

define behavior for ZMG_R_Customer alias Customer
persistent table zmg_customer
lock master
authorization master ( global )
etag master LocalLastChangedAt
{
  create;
  update;
  delete;

  field ( numbering : managed, readonly ) CustomerUUID;
  field ( readonly ) CustomerID, CreatedBy, CreatedAt, LastChangedBy, LastChangedAt, LocalLastChangedAt;
  field ( mandatory ) Name;

  determination setCustomerID on save { create; }

  validation validateName on save { create; field Name; }

  mapping for zmg_customer corresponding
  {
    CustomerUUID       = customer_uuid;
    CustomerID         = customer_id;
    Name               = name;
    Street             = street;
    PostalCode         = postal_code;
    City               = city;
    Country            = country;
    EMailAddress       = email;
    PhoneNumber        = phone;
${ADMIN_MAPPING}
  }
}
`;

SOURCES["zmg_c_customer.bdef.asbdef"] = `projection;
strict ( 2 );

define behavior for ZMG_C_Customer alias Customer
use etag
{
  use create;
  use update;
  use delete;
}
`;

SOURCES["zbp_mg_r_customer.clas.abap"] = `"! <p class="shorttext synchronized">Behavior pool of ZMG_R_CUSTOMER</p>
CLASS zbp_mg_r_customer DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zmg_r_customer.
ENDCLASS.



CLASS zbp_mg_r_customer IMPLEMENTATION.
ENDCLASS.
`;

SOURCES["zbp_mg_r_customer.clas.locals_imp.abap"] = `CLASS lhc_customer DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR Customer RESULT result.

    METHODS setCustomerID FOR DETERMINE ON SAVE
      IMPORTING keys FOR Customer~setCustomerID.

    METHODS validateName FOR VALIDATE ON SAVE
      IMPORTING keys FOR Customer~validateName.
ENDCLASS.

CLASS lhc_customer IMPLEMENTATION.

${GLOBAL_AUTHORIZATIONS("Customer")}
${DRAW_NUMBER("zmg_r_customer", "Customer", "CustomerID", "ZMG_CUST")}
  METHOD validateName.
    READ ENTITIES OF zmg_r_customer IN LOCAL MODE
      ENTITY Customer
        FIELDS ( Name ) WITH CORRESPONDING #( keys )
      RESULT DATA(customers).

    LOOP AT customers INTO DATA(customer) WHERE Name IS INITIAL.
      APPEND VALUE #( %tky = customer-%tky ) TO failed-customer.
      APPEND VALUE #( %tky          = customer-%tky
                      %msg          = new_message( id       = 'ZMG_SALES'
                                                   number   = '009'
                                                   severity = if_abap_behv_message=>severity-error )
                      %element-Name = if_abap_behv=>mk-on ) TO reported-customer.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.
`;

// --- Product ------------------------------------------------------------------------------------

SOURCES["zmg_product.tabl.astabl"] = `${TABLE_HEADER("Product")}
define table zmg_product {
  key client            : abap.clnt not null;
  key product_uuid      : sysuuid_x16 not null;
  product_id            : abap.numc(10);
  name                  : abap.char(80);
  description           : abap.char(256);
  @Semantics.amount.currencyCode : 'zmg_product.currency_code'
  unit_price            : abap.curr(15,2);
  currency_code         : abap.cuky;
  base_unit             : abap.unit(3);
${ADMIN_COLUMNS}
}
`;

SOURCES["zmg_r_product.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Product'
define root view entity ZMG_R_Product
  as select from zmg_product
{
      @EndUserText.label: 'Product UUID'
  key product_uuid          as ProductUUID,
      @EndUserText.label: 'Product'
      product_id            as ProductID,
      @EndUserText.label: 'Name'
      name                  as Name,
      @EndUserText.label: 'Description'
      description           as Description,
      @EndUserText.label: 'Unit Price'
      @Semantics.amount.currencyCode: 'CurrencyCode'
      unit_price            as UnitPrice,
      @EndUserText.label: 'Currency'
      currency_code         as CurrencyCode,
      @EndUserText.label: 'Unit'
      base_unit             as BaseUnit,
${ADMIN_ELEMENTS}
}
`;

SOURCES["zmg_c_product.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Product'
@Metadata.allowExtensions: true
@Search.searchable: true
@ObjectModel.semanticKey: [ 'ProductID' ]
define root view entity ZMG_C_Product
  provider contract transactional_query
  as projection on ZMG_R_Product
{
  key ProductUUID,
      @Search.defaultSearchElement: true
      @ObjectModel.text.element: [ 'Name' ]
      ProductID,
      @Search.defaultSearchElement: true
      Name,
      Description,
      UnitPrice,
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_Currency', element: 'Currency' } } ]
      CurrencyCode,
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_UnitOfMeasure', element: 'UnitOfMeasure' } } ]
      BaseUnit,
      CreatedBy,
      CreatedAt,
      LastChangedBy,
      LastChangedAt,
      LocalLastChangedAt
}
`;

SOURCES["zmg_c_product.ddlx.asddlxs"] = `@Metadata.layer: #CORE
@UI.headerInfo: {
  typeName: 'Product',
  typeNamePlural: 'Products',
  title: { type: #STANDARD, value: 'Name' },
  description: { type: #STANDARD, value: 'ProductID' }
}
@UI.presentationVariant: [ { sortOrder: [ { by: 'ProductID', direction: #ASC } ] } ]
annotate entity ZMG_C_Product with
{
  @UI.facet: [ { id: 'Product', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: 'Product', position: 10 },
               { id: 'Price', purpose: #STANDARD, type: #FIELDGROUP_REFERENCE, targetQualifier: 'Price', label: 'Price', position: 20 } ]
  @UI.hidden: true
  ProductUUID;

  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ],
         selectionField: [ { position: 10 } ] }
  @UI.textArrangement: #TEXT_SEPARATE
  ProductID;

  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],
         identification: [ { position: 20 } ] }
  Name;

  @UI.identification: [ { position: 30 } ]
  Description;

  @UI: { lineItem:   [ { position: 30, importance: #HIGH } ],
         fieldGroup: [ { qualifier: 'Price', position: 10 } ] }
  UnitPrice;

  @UI: { fieldGroup:     [ { qualifier: 'Price', position: 20 } ],
         selectionField: [ { position: 20 } ] }
  CurrencyCode;

  @UI: { lineItem:   [ { position: 40, importance: #MEDIUM } ],
         fieldGroup: [ { qualifier: 'Price', position: 30 } ] }
  BaseUnit;

${ADMIN_UI}
}
`;

SOURCES["zmg_r_product.bdef.asbdef"] = `managed implementation in class zbp_mg_r_product unique;
strict ( 2 );

define behavior for ZMG_R_Product alias Product
persistent table zmg_product
lock master
authorization master ( global )
etag master LocalLastChangedAt
{
  create;
  update;
  delete;

  field ( numbering : managed, readonly ) ProductUUID;
  field ( readonly ) ProductID, CreatedBy, CreatedAt, LastChangedBy, LastChangedAt, LocalLastChangedAt;
  field ( mandatory ) Name, UnitPrice, CurrencyCode, BaseUnit;

  determination setProductID on save { create; }

  validation validatePrice on save { create; field UnitPrice, CurrencyCode; }

  mapping for zmg_product corresponding
  {
    ProductUUID        = product_uuid;
    ProductID          = product_id;
    Name               = name;
    Description        = description;
    UnitPrice          = unit_price;
    CurrencyCode       = currency_code;
    BaseUnit           = base_unit;
${ADMIN_MAPPING}
  }
}
`;

SOURCES["zmg_c_product.bdef.asbdef"] = `projection;
strict ( 2 );

define behavior for ZMG_C_Product alias Product
use etag
{
  use create;
  use update;
  use delete;
}
`;

SOURCES["zbp_mg_r_product.clas.abap"] = `"! <p class="shorttext synchronized">Behavior pool of ZMG_R_PRODUCT</p>
CLASS zbp_mg_r_product DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zmg_r_product.
ENDCLASS.



CLASS zbp_mg_r_product IMPLEMENTATION.
ENDCLASS.
`;

SOURCES["zbp_mg_r_product.clas.locals_imp.abap"] = `CLASS lhc_product DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR Product RESULT result.

    METHODS setProductID FOR DETERMINE ON SAVE
      IMPORTING keys FOR Product~setProductID.

    METHODS validatePrice FOR VALIDATE ON SAVE
      IMPORTING keys FOR Product~validatePrice.
ENDCLASS.

CLASS lhc_product IMPLEMENTATION.

${GLOBAL_AUTHORIZATIONS("Product")}
${DRAW_NUMBER("zmg_r_product", "Product", "ProductID", "ZMG_PROD")}
  METHOD validatePrice.
    READ ENTITIES OF zmg_r_product IN LOCAL MODE
      ENTITY Product
        FIELDS ( UnitPrice CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(products).

    LOOP AT products INTO DATA(product).
      IF product-UnitPrice < 0.
        APPEND VALUE #( %tky = product-%tky ) TO failed-product.
        APPEND VALUE #( %tky               = product-%tky
                        %msg               = new_message( id       = 'ZMG_SALES'
                                                          number   = '010'
                                                          severity = if_abap_behv_message=>severity-error )
                        %element-UnitPrice = if_abap_behv=>mk-on ) TO reported-product.
      ENDIF.
      IF product-CurrencyCode IS INITIAL.
        APPEND VALUE #( %tky = product-%tky ) TO failed-product.
        APPEND VALUE #( %tky                  = product-%tky
                        %msg                  = new_message( id       = 'ZMG_SALES'
                                                             number   = '011'
                                                             severity = if_abap_behv_message=>severity-error )
                        %element-CurrencyCode = if_abap_behv=>mk-on ) TO reported-product.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.
`;

// --- Sales order and its items (draft) -----------------------------------------------------------

SOURCES["zmg_sorder.tabl.astabl"] = `${TABLE_HEADER("Sales order")}
define table zmg_sorder {
  key client            : abap.clnt not null;
  key sales_order_uuid  : sysuuid_x16 not null;
  sales_order_id        : abap.numc(10);
  customer_id           : abap.numc(10);
  order_date            : abap.dats;
  status                : abap.char(1);
  @Semantics.amount.currencyCode : 'zmg_sorder.currency_code'
  total_amount          : abap.curr(15,2);
  currency_code         : abap.cuky;
  notes                 : abap.char(256);
  document              : abap.rawstring(0);
  document_mime_type    : abap.char(128);
  document_name         : abap.char(128);
${ADMIN_COLUMNS}
}
`;

SOURCES["zmg_sorder_item.tabl.astabl"] = `${TABLE_HEADER("Sales order item")}
define table zmg_sorder_item {
  key client            : abap.clnt not null;
  key item_uuid         : sysuuid_x16 not null;
  sales_order_uuid      : sysuuid_x16;
  item_number           : abap.numc(4);
  product_id            : abap.numc(10);
  @Semantics.quantity.unitOfMeasure : 'zmg_sorder_item.quantity_unit'
  quantity              : abap.quan(13,3);
  quantity_unit         : abap.unit(3);
  @Semantics.amount.currencyCode : 'zmg_sorder_item.currency_code'
  unit_price            : abap.curr(15,2);
  @Semantics.amount.currencyCode : 'zmg_sorder_item.currency_code'
  amount                : abap.curr(15,2);
  currency_code         : abap.cuky;
  local_last_changed_at : abp_locinst_lastchange_tstmpl;
}
`;

SOURCES["zmg_r_salesorder.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Sales Order'
define root view entity ZMG_R_SalesOrder
  as select from zmg_sorder
  composition [0..*] of ZMG_R_SalesOrderItem as _Item
  association [0..1] to ZMG_R_Customer        as _Customer on $projection.CustomerID = _Customer.CustomerID
{
      @EndUserText.label: 'Sales Order UUID'
  key sales_order_uuid      as SalesOrderUUID,
      @EndUserText.label: 'Sales Order'
      sales_order_id        as SalesOrderID,
      @EndUserText.label: 'Customer'
      customer_id           as CustomerID,
      @EndUserText.label: 'Order Date'
      order_date            as OrderDate,
      @EndUserText.label: 'Status'
      @ObjectModel.text.element: [ 'StatusText' ]
      status                as Status,
      @EndUserText.label: 'Status Text'
      cast( case status when 'N' then 'New' when 'C' then 'Confirmed' when 'X' then 'Cancelled' else '' end as abap.char(20) ) as StatusText,
      @EndUserText.label: 'Status Criticality'
      cast( case status when 'C' then 3 when 'X' then 1 else 2 end as abap.int1 ) as StatusCriticality,
      @EndUserText.label: 'Total Amount'
      @Semantics.amount.currencyCode: 'CurrencyCode'
      total_amount          as TotalAmount,
      @EndUserText.label: 'Currency'
      currency_code         as CurrencyCode,
      @EndUserText.label: 'Notes'
      notes                 as Notes,
      @EndUserText.label: 'Document'
      @Semantics.largeObject: { mimeType: 'DocumentMimeType', fileName: 'DocumentName',
                                contentDispositionPreference: #INLINE,
                                acceptableMimeTypes: [ 'application/pdf' ] }
      document              as Document,
      @EndUserText.label: 'Document Type'
      @Semantics.mimeType: true
      document_mime_type    as DocumentMimeType,
      @EndUserText.label: 'Document Name'
      document_name         as DocumentName,
${ADMIN_ELEMENTS},

      _Item,
      _Customer
}
`;

SOURCES["zmg_r_salesorderitem.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Sales Order Item'
define view entity ZMG_R_SalesOrderItem
  as select from zmg_sorder_item
  association        to parent ZMG_R_SalesOrder as _SalesOrder on $projection.SalesOrderUUID = _SalesOrder.SalesOrderUUID
  association [0..1] to ZMG_R_Product           as _Product    on $projection.ProductID = _Product.ProductID
{
      @EndUserText.label: 'Item UUID'
  key item_uuid             as ItemUUID,
      @EndUserText.label: 'Sales Order UUID'
      sales_order_uuid      as SalesOrderUUID,
      @EndUserText.label: 'Item'
      item_number           as ItemNumber,
      @EndUserText.label: 'Product'
      product_id            as ProductID,
      @EndUserText.label: 'Quantity'
      @Semantics.quantity.unitOfMeasure: 'QuantityUnit'
      quantity              as Quantity,
      @EndUserText.label: 'Unit'
      quantity_unit         as QuantityUnit,
      @EndUserText.label: 'Unit Price'
      @Semantics.amount.currencyCode: 'CurrencyCode'
      unit_price            as UnitPrice,
      @EndUserText.label: 'Amount'
      @Semantics.amount.currencyCode: 'CurrencyCode'
      amount                as Amount,
      @EndUserText.label: 'Currency'
      currency_code         as CurrencyCode,
      @Semantics.systemDateTime.localInstanceLastChangedAt: true
      local_last_changed_at as LocalLastChangedAt,

      _SalesOrder,
      _Product
}
`;

SOURCES["zmg_c_salesorder.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Sales Order'
@Metadata.allowExtensions: true
@Search.searchable: true
@ObjectModel.semanticKey: [ 'SalesOrderID' ]
define root view entity ZMG_C_SalesOrder
  provider contract transactional_query
  as projection on ZMG_R_SalesOrder
{
  key SalesOrderUUID,
      @Search.defaultSearchElement: true
      SalesOrderID,
      @Search.defaultSearchElement: true
      @ObjectModel.text.element: [ 'CustomerName' ]
      @Consumption.valueHelpDefinition: [ { entity: { name: 'ZMG_C_Customer', element: 'CustomerID' } } ]
      CustomerID,
      @EndUserText.label: 'Customer Name'
      _Customer.Name as CustomerName,
      OrderDate,
      Status,
      StatusText,
      StatusCriticality,
      TotalAmount,
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_Currency', element: 'Currency' } } ]
      CurrencyCode,
      Notes,
      Document,
      DocumentMimeType,
      DocumentName,
      CreatedBy,
      CreatedAt,
      LastChangedBy,
      LastChangedAt,
      LocalLastChangedAt,

      _Item     : redirected to composition child ZMG_C_SalesOrderItem,
      _Customer : redirected to ZMG_C_Customer
}
`;

SOURCES["zmg_c_salesorderitem.ddls.asddls"] = `@AccessControl.authorizationCheck: #NOT_REQUIRED
@EndUserText.label: 'Sales Order Item'
@Metadata.allowExtensions: true
define view entity ZMG_C_SalesOrderItem
  as projection on ZMG_R_SalesOrderItem
{
  key ItemUUID,
      SalesOrderUUID,
      ItemNumber,
      @ObjectModel.text.element: [ 'ProductName' ]
      @Consumption.valueHelpDefinition: [ { entity: { name: 'ZMG_C_Product', element: 'ProductID' } } ]
      ProductID,
      @EndUserText.label: 'Product Name'
      _Product.Name as ProductName,
      Quantity,
      QuantityUnit,
      UnitPrice,
      Amount,
      CurrencyCode,
      LocalLastChangedAt,

      _SalesOrder : redirected to parent ZMG_C_SalesOrder,
      _Product    : redirected to ZMG_C_Product
}
`;

SOURCES["zmg_c_salesorder.ddlx.asddlxs"] = `@Metadata.layer: #CORE
@UI.headerInfo: {
  typeName: 'Sales Order',
  typeNamePlural: 'Sales Orders',
  title: { type: #STANDARD, value: 'SalesOrderID' },
  description: { type: #STANDARD, value: 'CustomerName' }
}
@UI.presentationVariant: [ { sortOrder: [ { by: 'SalesOrderID', direction: #DESC } ] } ]
annotate entity ZMG_C_SalesOrder with
{
  @UI.facet: [ { id: 'SalesOrder', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: 'Sales Order', position: 10 },
               { id: 'Amounts', purpose: #STANDARD, type: #FIELDGROUP_REFERENCE, targetQualifier: 'Amounts', label: 'Amounts', position: 20 },
               { id: 'Item', purpose: #STANDARD, type: #LINEITEM_REFERENCE, label: 'Items', position: 30, targetElement: '_Item' } ]
  @UI.hidden: true
  SalesOrderUUID;

  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ],
         selectionField: [ { position: 10 } ] }
  SalesOrderID;

  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],
         identification: [ { position: 20 } ],
         selectionField: [ { position: 20 } ] }
  @UI.textArrangement: #TEXT_FIRST
  CustomerID;

  @UI.hidden: true
  CustomerName;

  @UI: { lineItem:       [ { position: 30, importance: #MEDIUM } ],
         identification: [ { position: 30 } ],
         selectionField: [ { position: 30 } ] }
  OrderDate;

  @UI: { lineItem:       [ { position: 40, importance: #HIGH, criticality: 'StatusCriticality' },
                           { type: #FOR_ACTION, dataAction: 'confirmOrder', label: 'Confirm' },
                           { type: #FOR_ACTION, dataAction: 'cancelOrder', label: 'Cancel Order' } ],
         identification: [ { position: 40, criticality: 'StatusCriticality' },
                           { type: #FOR_ACTION, dataAction: 'confirmOrder', label: 'Confirm' },
                           { type: #FOR_ACTION, dataAction: 'cancelOrder', label: 'Cancel Order' },
                           { type: #FOR_ACTION, dataAction: 'printOrder', label: 'Print' } ],
         selectionField: [ { position: 40 } ] }
  @UI.textArrangement: #TEXT_ONLY
  Status;

  @UI.hidden: true
  StatusText;

  @UI.hidden: true
  StatusCriticality;

  @UI: { lineItem:   [ { position: 50, importance: #HIGH } ],
         fieldGroup: [ { qualifier: 'Amounts', position: 10 } ] }
  TotalAmount;

  @UI.fieldGroup: [ { qualifier: 'Amounts', position: 20 } ]
  CurrencyCode;

  @UI.identification: [ { position: 50 } ]
  Notes;

  @UI.identification: [ { position: 60 } ]
  Document;

  @UI.hidden: true
  DocumentMimeType;

  @UI.hidden: true
  DocumentName;

${ADMIN_UI}
}
`;

SOURCES["zmg_c_salesorderitem.ddlx.asddlxs"] = `@Metadata.layer: #CORE
@UI.headerInfo: {
  typeName: 'Item',
  typeNamePlural: 'Items',
  title: { type: #STANDARD, value: 'ItemNumber' },
  description: { type: #STANDARD, value: 'ProductName' }
}
@UI.presentationVariant: [ { sortOrder: [ { by: 'ItemNumber', direction: #ASC } ] } ]
annotate entity ZMG_C_SalesOrderItem with
{
  @UI.facet: [ { id: 'Item', purpose: #STANDARD, type: #IDENTIFICATION_REFERENCE, label: 'Item', position: 10 } ]
  @UI.hidden: true
  ItemUUID;

  @UI.hidden: true
  SalesOrderUUID;

  @UI: { lineItem:       [ { position: 10, importance: #HIGH } ],
         identification: [ { position: 10 } ] }
  ItemNumber;

  @UI: { lineItem:       [ { position: 20, importance: #HIGH } ],
         identification: [ { position: 20 } ] }
  @UI.textArrangement: #TEXT_FIRST
  ProductID;

  @UI.hidden: true
  ProductName;

  @UI: { lineItem:       [ { position: 30, importance: #HIGH } ],
         identification: [ { position: 30 } ] }
  Quantity;

  @UI.identification: [ { position: 40 } ]
  QuantityUnit;

  @UI: { lineItem:       [ { position: 40, importance: #MEDIUM } ],
         identification: [ { position: 50 } ] }
  UnitPrice;

  @UI: { lineItem:       [ { position: 50, importance: #HIGH } ],
         identification: [ { position: 60 } ] }
  Amount;

  @UI.identification: [ { position: 70 } ]
  CurrencyCode;

  @UI.hidden: true
  LocalLastChangedAt;
}
`;

SOURCES["zmg_r_salesorder.bdef.asbdef"] = `managed implementation in class zbp_mg_r_salesorder unique;
strict ( 2 );
with draft;

define behavior for ZMG_R_SalesOrder alias SalesOrder
persistent table zmg_sorder
draft table zmg_d_sorder
lock master total etag LastChangedAt
authorization master ( global )
etag master LocalLastChangedAt
{
  create;
  update;
  delete;
  association _Item { create; with draft; }

  field ( numbering : managed, readonly ) SalesOrderUUID;
  field ( readonly ) SalesOrderID, Status, TotalAmount, Document, DocumentMimeType, DocumentName,
                     CreatedBy, CreatedAt, LastChangedBy, LastChangedAt, LocalLastChangedAt;
  field ( mandatory ) CustomerID, OrderDate, CurrencyCode;

  action ( features : instance ) confirmOrder result [1] $self;
  action ( features : instance ) cancelOrder result [1] $self;
  action ( features : instance ) printOrder result [1] $self;
  internal action recalculateTotal;

  determination setDefaults on modify { create; }
  determination calculateTotal on modify { field CurrencyCode; }
  determination setSalesOrderID on save { create; }

  validation validateCustomer on save { create; field CustomerID; }
  validation validateHeader on save { create; field OrderDate, CurrencyCode; }

  draft action Edit;
  draft action Activate optimized;
  draft action Discard;
  draft action Resume;
  draft determine action Prepare { validation validateCustomer; validation validateHeader;
                                   validation SalesOrderItem~validateProduct; validation SalesOrderItem~validateQuantity; }

  mapping for zmg_sorder corresponding
  {
    SalesOrderUUID     = sales_order_uuid;
    SalesOrderID       = sales_order_id;
    CustomerID         = customer_id;
    OrderDate          = order_date;
    Status             = status;
    TotalAmount        = total_amount;
    CurrencyCode       = currency_code;
    Notes              = notes;
    Document           = document;
    DocumentMimeType   = document_mime_type;
    DocumentName       = document_name;
${ADMIN_MAPPING}
  }
}

define behavior for ZMG_R_SalesOrderItem alias SalesOrderItem
persistent table zmg_sorder_item
draft table zmg_d_sorder_it
lock dependent by _SalesOrder
authorization dependent by _SalesOrder
etag master LocalLastChangedAt
{
  update;
  delete;
  association _SalesOrder { with draft; }

  field ( numbering : managed, readonly ) ItemUUID;
  field ( readonly ) SalesOrderUUID, ItemNumber, QuantityUnit, UnitPrice, Amount, CurrencyCode, LocalLastChangedAt;
  field ( mandatory ) ProductID, Quantity;

  determination setItemNumber on modify { create; }
  determination calculateAmount on modify { create; field ProductID, Quantity; }

  validation validateProduct on save { create; field ProductID; }
  validation validateQuantity on save { create; field Quantity; }

  mapping for zmg_sorder_item corresponding
  {
    ItemUUID           = item_uuid;
    SalesOrderUUID     = sales_order_uuid;
    ItemNumber         = item_number;
    ProductID          = product_id;
    Quantity           = quantity;
    QuantityUnit       = quantity_unit;
    UnitPrice          = unit_price;
    Amount             = amount;
    CurrencyCode       = currency_code;
    LocalLastChangedAt = local_last_changed_at;
  }
}
`;

SOURCES["zmg_c_salesorder.bdef.asbdef"] = `projection;
strict ( 2 );
use draft;

define behavior for ZMG_C_SalesOrder alias SalesOrder
use etag
{
  use create;
  use update;
  use delete;

  use action confirmOrder;
  use action cancelOrder;
  use action printOrder;

  use action Edit;
  use action Activate;
  use action Discard;
  use action Resume;
  use action Prepare;

  use association _Item { create; with draft; }
}

define behavior for ZMG_C_SalesOrderItem alias SalesOrderItem
use etag
{
  use update;
  use delete;

  use association _SalesOrder { with draft; }
}
`;

SOURCES["zbp_mg_r_salesorder.clas.abap"] = `"! <p class="shorttext synchronized">Behavior pool of ZMG_R_SALESORDER</p>
CLASS zbp_mg_r_salesorder DEFINITION PUBLIC ABSTRACT FINAL FOR BEHAVIOR OF zmg_r_salesorder.
ENDCLASS.



CLASS zbp_mg_r_salesorder IMPLEMENTATION.
ENDCLASS.
`;

SOURCES["zbp_mg_r_salesorder.clas.locals_imp.abap"] = `CLASS lhc_salesorder DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    CONSTANTS:
      BEGIN OF status,
        new       TYPE c LENGTH 1 VALUE 'N',
        confirmed TYPE c LENGTH 1 VALUE 'C',
        cancelled TYPE c LENGTH 1 VALUE 'X',
      END OF status.

    METHODS get_global_authorizations FOR GLOBAL AUTHORIZATION
      IMPORTING REQUEST requested_authorizations FOR SalesOrder RESULT result.

    METHODS get_instance_features FOR INSTANCE FEATURES
      IMPORTING keys REQUEST requested_features FOR SalesOrder RESULT result.

    METHODS confirmOrder FOR MODIFY
      IMPORTING keys FOR ACTION SalesOrder~confirmOrder RESULT result.

    METHODS cancelOrder FOR MODIFY
      IMPORTING keys FOR ACTION SalesOrder~cancelOrder RESULT result.

    METHODS printOrder FOR MODIFY
      IMPORTING keys FOR ACTION SalesOrder~printOrder RESULT result.

    METHODS recalculateTotal FOR MODIFY
      IMPORTING keys FOR ACTION SalesOrder~recalculateTotal.

    METHODS setDefaults FOR DETERMINE ON MODIFY
      IMPORTING keys FOR SalesOrder~setDefaults.

    METHODS calculateTotal FOR DETERMINE ON MODIFY
      IMPORTING keys FOR SalesOrder~calculateTotal.

    METHODS setSalesOrderID FOR DETERMINE ON SAVE
      IMPORTING keys FOR SalesOrder~setSalesOrderID.

    METHODS validateCustomer FOR VALIDATE ON SAVE
      IMPORTING keys FOR SalesOrder~validateCustomer.

    METHODS validateHeader FOR VALIDATE ON SAVE
      IMPORTING keys FOR SalesOrder~validateHeader.
ENDCLASS.

CLASS lhc_salesorder IMPLEMENTATION.

${GLOBAL_AUTHORIZATIONS("SalesOrder", ["confirmOrder", "cancelOrder", "printOrder"])}
  METHOD get_instance_features.
    " a new order can be confirmed or cancelled; a confirmed one cancelled; an order is printed
    " once it is saved (the active instance), when it is not cancelled
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( Status ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders)
      FAILED failed.

    result = VALUE #( FOR order IN orders
                      ( %tky                 = order-%tky
                        %action-confirmOrder = COND #( WHEN order-Status = status-new AND order-%is_draft = if_abap_behv=>mk-off
                                                       THEN if_abap_behv=>fc-o-enabled ELSE if_abap_behv=>fc-o-disabled )
                        %action-cancelOrder  = COND #( WHEN order-Status <> status-cancelled AND order-%is_draft = if_abap_behv=>mk-off
                                                       THEN if_abap_behv=>fc-o-enabled ELSE if_abap_behv=>fc-o-disabled )
                        %action-printOrder   = COND #( WHEN order-Status <> status-cancelled AND order-%is_draft = if_abap_behv=>mk-off
                                                       THEN if_abap_behv=>fc-o-enabled ELSE if_abap_behv=>fc-o-disabled ) ) ).
  ENDMETHOD.

  METHOD confirmOrder.
    " an order is confirmed with at least one item
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( SalesOrderID Status ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder BY \\_Item
        FIELDS ( SalesOrderUUID ) WITH CORRESPONDING #( orders )
      RESULT DATA(items).

    DATA updates TYPE TABLE FOR UPDATE zmg_r_salesorder\\\\SalesOrder.
    LOOP AT orders INTO DATA(order).
      IF NOT line_exists( items[ SalesOrderUUID = order-SalesOrderUUID ] ).
        APPEND VALUE #( %tky = order-%tky ) TO failed-salesorder.
        APPEND VALUE #( %tky = order-%tky
                        %msg = new_message( id       = 'ZMG_SALES'
                                            number   = '007'
                                            severity = if_abap_behv_message=>severity-error
                                            v1       = order-SalesOrderID ) ) TO reported-salesorder.
        CONTINUE.
      ENDIF.
      APPEND VALUE #( %tky = order-%tky Status = status-confirmed ) TO updates.
      APPEND VALUE #( %tky = order-%tky
                      %msg = new_message( id       = 'ZMG_SALES'
                                          number   = '005'
                                          severity = if_abap_behv_message=>severity-success
                                          v1       = order-SalesOrderID ) ) TO reported-salesorder.
    ENDLOOP.

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        UPDATE FIELDS ( Status ) WITH updates.

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(confirmed).

    result = VALUE #( FOR c IN confirmed ( %tky = c-%tky %param = c ) ).
  ENDMETHOD.

  METHOD cancelOrder.
    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        UPDATE FIELDS ( Status )
        WITH VALUE #( FOR key IN keys ( %tky = key-%tky Status = status-cancelled ) ).

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    result = VALUE #( FOR order IN orders ( %tky = order-%tky %param = order ) ).
    reported-salesorder = VALUE #( FOR order IN orders
                                   ( %tky = order-%tky
                                     %msg = new_message( id       = 'ZMG_SALES'
                                                         number   = '006'
                                                         severity = if_abap_behv_message=>severity-success
                                                         v1       = order-SalesOrderID ) ) ).
  ENDMETHOD.

  METHOD printOrder.
    " the form ZMG_SALES_ORDER (forms/ZMG_SALES_ORDER/ of the project; on SAP, the form template
    " of the app Maintain Form Templates) with the data of the service definition ZMG_FP_SALESORDER,
    " rendered into a PDF kept in the element Document
    DATA pdf TYPE xstring.

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( SalesOrderID ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    DATA updates TYPE TABLE FOR UPDATE zmg_r_salesorder\\\\SalesOrder.
    LOOP AT orders INTO DATA(order).
      TRY.
          DATA(data_provider) = cl_fp_fdp_services=>get_instance( iv_service_definition = 'ZMG_FP_SALESORDER' ).
          DATA(form_keys) = data_provider->get_keys( ).
          form_keys[ name = 'SALESORDERUUID' ]-value = order-SalesOrderUUID.
          DATA(xml) = data_provider->read_to_xml( form_keys ).
          DATA(form) = cl_fp_form_reader=>create_form_reader( 'ZMG_SALES_ORDER' ).
          cl_fp_ads_util=>render_pdf( EXPORTING iv_xml_data   = xml
                                                iv_xdp_layout = form->get_layout( )
                                                iv_locale     = 'en_US'
                                      IMPORTING ev_pdf        = pdf ).
          APPEND VALUE #( %tky             = order-%tky
                          Document         = pdf
                          DocumentMimeType = 'application/pdf'
                          DocumentName     = |SalesOrder-{ order-SalesOrderID }.pdf| ) TO updates.
          APPEND VALUE #( %tky = order-%tky
                          %msg = new_message( id       = 'ZMG_SALES'
                                              number   = '008'
                                              severity = if_abap_behv_message=>severity-success
                                              v1       = order-SalesOrderID ) ) TO reported-salesorder.
        CATCH cx_fp_fdp_error cx_fp_form_reader cx_fp_ads_util INTO DATA(error).
          APPEND VALUE #( %tky = order-%tky ) TO failed-salesorder.
          APPEND VALUE #( %tky = order-%tky
                          %msg = new_message_with_text( severity = if_abap_behv_message=>severity-error
                                                        text     = error->get_text( ) ) ) TO reported-salesorder.
      ENDTRY.
    ENDLOOP.

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        UPDATE FIELDS ( Document DocumentMimeType DocumentName ) WITH updates.

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        ALL FIELDS WITH CORRESPONDING #( keys )
      RESULT DATA(printed).

    result = VALUE #( FOR p IN printed ( %tky = p-%tky %param = p ) ).
  ENDMETHOD.

  METHOD recalculateTotal.
    " the total amount: the amounts of the items in the currency of the order
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder BY \\_Item
        FIELDS ( SalesOrderUUID Amount CurrencyCode ) WITH CORRESPONDING #( orders )
      RESULT DATA(items).

    LOOP AT orders ASSIGNING FIELD-SYMBOL(<order>).
      <order>-TotalAmount = 0.
      LOOP AT items INTO DATA(item) WHERE SalesOrderUUID = <order>-SalesOrderUUID AND CurrencyCode = <order>-CurrencyCode.
        <order>-TotalAmount = <order>-TotalAmount + item-Amount.
      ENDLOOP.
    ENDLOOP.

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        UPDATE FIELDS ( TotalAmount ) WITH CORRESPONDING #( orders ).
  ENDMETHOD.

  METHOD setDefaults.
    " a new order: status new, dated today, in euros
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( Status OrderDate CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    DELETE orders WHERE Status IS NOT INITIAL AND OrderDate IS NOT INITIAL AND CurrencyCode IS NOT INITIAL.
    CHECK orders IS NOT INITIAL.

    DATA(today) = cl_abap_context_info=>get_system_date( ).
    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        UPDATE FIELDS ( Status OrderDate CurrencyCode )
        WITH VALUE #( FOR order IN orders
                      ( %tky         = order-%tky
                        Status       = COND #( WHEN order-Status IS INITIAL THEN status-new ELSE order-Status )
                        OrderDate    = COND #( WHEN order-OrderDate IS INITIAL THEN today ELSE order-OrderDate )
                        CurrencyCode = COND #( WHEN order-CurrencyCode IS INITIAL THEN 'EUR' ELSE order-CurrencyCode ) ) ).
  ENDMETHOD.

  METHOD calculateTotal.
    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        EXECUTE recalculateTotal
        FROM CORRESPONDING #( keys ).
  ENDMETHOD.

${DRAW_NUMBER("zmg_r_salesorder", "SalesOrder", "SalesOrderID", "ZMG_ORDER")}
  METHOD validateCustomer.
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( CustomerID ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    LOOP AT orders INTO DATA(order).
      APPEND VALUE #( %tky = order-%tky %state_area = 'VALIDATE_CUSTOMER' ) TO reported-salesorder.
      IF order-CustomerID IS NOT INITIAL.
        SELECT SINGLE FROM zmg_r_customer FIELDS CustomerID WHERE CustomerID = @order-CustomerID INTO @DATA(found).
        IF sy-subrc = 0.
          CONTINUE.
        ENDIF.
      ENDIF.
      APPEND VALUE #( %tky = order-%tky ) TO failed-salesorder.
      APPEND VALUE #( %tky                = order-%tky
                      %state_area         = 'VALIDATE_CUSTOMER'
                      %msg                = new_message( id       = 'ZMG_SALES'
                                                         number   = '001'
                                                         severity = if_abap_behv_message=>severity-error
                                                         v1       = order-CustomerID )
                      %element-CustomerID = if_abap_behv=>mk-on ) TO reported-salesorder.
    ENDLOOP.
  ENDMETHOD.

  METHOD validateHeader.
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        FIELDS ( OrderDate CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    LOOP AT orders INTO DATA(order).
      IF order-OrderDate IS INITIAL.
        APPEND VALUE #( %tky = order-%tky ) TO failed-salesorder.
        APPEND VALUE #( %tky               = order-%tky
                        %msg               = new_message( id       = 'ZMG_SALES'
                                                          number   = '012'
                                                          severity = if_abap_behv_message=>severity-error )
                        %element-OrderDate = if_abap_behv=>mk-on ) TO reported-salesorder.
      ENDIF.
      IF order-CurrencyCode IS INITIAL.
        APPEND VALUE #( %tky = order-%tky ) TO failed-salesorder.
        APPEND VALUE #( %tky                  = order-%tky
                        %msg                  = new_message( id       = 'ZMG_SALES'
                                                             number   = '011'
                                                             severity = if_abap_behv_message=>severity-error )
                        %element-CurrencyCode = if_abap_behv=>mk-on ) TO reported-salesorder.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.

CLASS lhc_salesorderitem DEFINITION INHERITING FROM cl_abap_behavior_handler.
  PRIVATE SECTION.
    METHODS setItemNumber FOR DETERMINE ON MODIFY
      IMPORTING keys FOR SalesOrderItem~setItemNumber.

    METHODS calculateAmount FOR DETERMINE ON MODIFY
      IMPORTING keys FOR SalesOrderItem~calculateAmount.

    METHODS validateProduct FOR VALIDATE ON SAVE
      IMPORTING keys FOR SalesOrderItem~validateProduct.

    METHODS validateQuantity FOR VALIDATE ON SAVE
      IMPORTING keys FOR SalesOrderItem~validateQuantity.
ENDCLASS.

CLASS lhc_salesorderitem IMPLEMENTATION.

  METHOD setItemNumber.
    " the items of an order are numbered 10, 20, 30…
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem BY \\_SalesOrder
        FIELDS ( SalesOrderUUID ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    DATA updates TYPE TABLE FOR UPDATE zmg_r_salesorder\\\\SalesOrderItem.
    LOOP AT orders INTO DATA(order).
      READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
        ENTITY SalesOrder BY \\_Item
          FIELDS ( ItemNumber ) WITH VALUE #( ( %tky = order-%tky ) )
        RESULT DATA(items).

      DATA(last) = REDUCE i( INIT max = 0 FOR i IN items NEXT max = COND #( WHEN i-ItemNumber > max THEN i-ItemNumber ELSE max ) ).
      LOOP AT items INTO DATA(item) WHERE ItemNumber IS INITIAL.
        last = last + 10.
        APPEND VALUE #( %tky = item-%tky ItemNumber = last ) TO updates.
      ENDLOOP.
    ENDLOOP.

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem
        UPDATE FIELDS ( ItemNumber ) WITH updates.
  ENDMETHOD.

  METHOD calculateAmount.
    " the price, unit and currency of the product, the amount of the item, the total of the order
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem
        FIELDS ( ProductID Quantity ) WITH CORRESPONDING #( keys )
      RESULT DATA(items).

    DATA updates TYPE TABLE FOR UPDATE zmg_r_salesorder\\\\SalesOrderItem.
    LOOP AT items INTO DATA(item).
      SELECT SINGLE FROM zmg_r_product
        FIELDS UnitPrice, CurrencyCode, BaseUnit
        WHERE ProductID = @item-ProductID
        INTO @DATA(product).
      IF sy-subrc <> 0.
        CLEAR product.
      ENDIF.
      APPEND VALUE #( %tky         = item-%tky
                      UnitPrice    = product-UnitPrice
                      CurrencyCode = product-CurrencyCode
                      QuantityUnit = product-BaseUnit
                      Amount       = item-Quantity * product-UnitPrice ) TO updates.
    ENDLOOP.

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem
        UPDATE FIELDS ( UnitPrice CurrencyCode QuantityUnit Amount ) WITH updates.

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem BY \\_SalesOrder
        FIELDS ( SalesOrderUUID ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    MODIFY ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrder
        EXECUTE recalculateTotal
        FROM CORRESPONDING #( orders ).
  ENDMETHOD.

  METHOD validateProduct.
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem
        FIELDS ( SalesOrderUUID ProductID CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(items).

    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem BY \\_SalesOrder
        FIELDS ( CurrencyCode ) WITH CORRESPONDING #( keys )
      RESULT DATA(orders).

    LOOP AT items INTO DATA(item).
      APPEND VALUE #( %tky = item-%tky %state_area = 'VALIDATE_PRODUCT' ) TO reported-salesorderitem.
      SELECT SINGLE FROM zmg_r_product FIELDS ProductID WHERE ProductID = @item-ProductID INTO @DATA(found).
      IF item-ProductID IS INITIAL OR sy-subrc <> 0.
        APPEND VALUE #( %tky = item-%tky ) TO failed-salesorderitem.
        APPEND VALUE #( %tky               = item-%tky
                        %state_area        = 'VALIDATE_PRODUCT'
                        %msg               = new_message( id       = 'ZMG_SALES'
                                                          number   = '002'
                                                          severity = if_abap_behv_message=>severity-error
                                                          v1       = item-ProductID )
                        %element-ProductID = if_abap_behv=>mk-on ) TO reported-salesorderitem.
        CONTINUE.
      ENDIF.
      " the price of the product in the currency of the order
      READ TABLE orders INTO DATA(order) WITH KEY SalesOrderUUID = item-SalesOrderUUID.
      IF sy-subrc = 0 AND order-CurrencyCode <> item-CurrencyCode.
        APPEND VALUE #( %tky = item-%tky ) TO failed-salesorderitem.
        APPEND VALUE #( %tky               = item-%tky
                        %state_area        = 'VALIDATE_PRODUCT'
                        %msg               = new_message( id       = 'ZMG_SALES'
                                                          number   = '004'
                                                          severity = if_abap_behv_message=>severity-error
                                                          v1       = item-ProductID
                                                          v2       = item-CurrencyCode
                                                          v3       = order-CurrencyCode )
                        %element-ProductID = if_abap_behv=>mk-on ) TO reported-salesorderitem.
      ENDIF.
    ENDLOOP.
  ENDMETHOD.

  METHOD validateQuantity.
    READ ENTITIES OF zmg_r_salesorder IN LOCAL MODE
      ENTITY SalesOrderItem
        FIELDS ( Quantity ) WITH CORRESPONDING #( keys )
      RESULT DATA(items).

    LOOP AT items INTO DATA(item) WHERE Quantity <= 0.
      APPEND VALUE #( %tky = item-%tky ) TO failed-salesorderitem.
      APPEND VALUE #( %tky              = item-%tky
                      %msg              = new_message( id       = 'ZMG_SALES'
                                                       number   = '003'
                                                       severity = if_abap_behv_message=>severity-error )
                      %element-Quantity = if_abap_behv=>mk-on ) TO reported-salesorderitem.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.
`;

SOURCES["zmg_sales.msag.xml"] = `<?xml version="1.0" encoding="utf-8"?>
<abapGit version="v1.0.0" serializer="LCL_OBJECT_MSAG" serializer_version="v1.0.0">
 <asx:abap xmlns:asx="http://www.sap.com/abapxml" version="1.0">
  <asx:values>
   <T100A>
    <ARBGB>ZMG_SALES</ARBGB>
    <MASTERLANG>E</MASTERLANG>
    <STEXT>Messages of the sales management</STEXT>
   </T100A>
   <T100>
${[
  ["001", "Customer &amp;1 does not exist"],
  ["002", "Product &amp;1 does not exist"],
  ["003", "The quantity must be greater than zero"],
  ["004", "Product &amp;1 is priced in &amp;2, the order in &amp;3"],
  ["005", "Sales order &amp;1 confirmed"],
  ["006", "Sales order &amp;1 cancelled"],
  ["007", "Sales order &amp;1 has no item: add one before confirming it"],
  ["008", "Sales order &amp;1 printed"],
  ["009", "Enter the name of the customer"],
  ["010", "The price must not be negative"],
  ["011", "Enter a currency"],
  ["012", "Enter the date of the order"],
]
  .map(([number, text]) => `    <T100>\n     <SPRSL>E</SPRSL>\n     <ARBGB>ZMG_SALES</ARBGB>\n     <MSGNR>${number}</MSGNR>\n     <TEXT>${text}</TEXT>\n    </T100>`)
  .join("\n")}
   </T100>
  </asx:values>
 </asx:abap>
</abapGit>
`;

// --- Services -----------------------------------------------------------------------------------

SOURCES["zmg_ui_sales.srvd.srvdsrv"] = `@EndUserText.label: 'Sales management'
define service ZMG_UI_SALES {
  expose ZMG_C_SalesOrder     as SalesOrder;
  expose ZMG_C_SalesOrderItem as SalesOrderItem;
  expose ZMG_C_Customer       as Customer;
  expose ZMG_C_Product        as Product;
}
`;

SOURCES["zmg_fp_salesorder.srvd.srvdsrv"] = `@EndUserText.label: 'Sales order form data'
@ObjectModel.leadingEntity.name: 'ZMG_R_SALESORDER'
define service ZMG_FP_SALESORDER {
  expose ZMG_R_SalesOrder     as SalesOrder;
  expose ZMG_R_SalesOrderItem as Item;
  expose ZMG_R_Customer       as Customer;
  expose ZMG_R_Product        as Product;
}
`;

SOURCES["zmg_ui_sales_o4.srvb.xml"] = srvbXml({ name: "ZMG_UI_SALES_O4", service: "ZMG_UI_SALES", description: "Sales management (OData V4, UI)" });

// --- Open RAP Runtime ---------------------------------------------------------------------------

PROJECT["rapt/number-ranges.json"] = `${JSON.stringify(
  {
    ZMG_CUST: { "01": { from: "1001", to: "9999999999" } },
    ZMG_PROD: { "01": { from: "1001", to: "9999999999" } },
    ZMG_ORDER: { "01": { from: "1001", to: "9999999999" } },
  },
  null,
  2,
)}\n`;

PROJECT["rapt/seed.json"] = `${JSON.stringify(
  {
    zmg_customer: [
      { customer_uuid: "4d470000-0000-4000-8000-000000000001", customer_id: "1", name: "Bistro du Port", street: "12 quai des Belges", postal_code: "13001", city: "Marseille", country: "FR", email: "contact@bistro.example" },
      { customer_uuid: "4d470000-0000-4000-8000-000000000002", customer_id: "2", name: "Hotel Lindenhof", street: "Lindenstrasse 4", postal_code: "10969", city: "Berlin", country: "DE", email: "info@lindenhof.example" },
      { customer_uuid: "4d470000-0000-4000-8000-000000000003", customer_id: "3", name: "Cafe Central", street: "Herrengasse 14", postal_code: "1010", city: "Wien", country: "AT", email: "office@central.example" },
    ],
    zmg_product: [
      { product_uuid: "4d470000-0000-4000-8000-000000000101", product_id: "1", name: "Espresso beans", description: "Arabica, 1 kg bag", unit_price: "24.90", currency_code: "EUR", base_unit: "KG" },
      { product_uuid: "4d470000-0000-4000-8000-000000000102", product_id: "2", name: "Espresso cups", description: "Porcelain, box of 6", unit_price: "18.50", currency_code: "EUR", base_unit: "PC" },
      { product_uuid: "4d470000-0000-4000-8000-000000000103", product_id: "3", name: "Milk frother", description: "Stainless steel", unit_price: "89.00", currency_code: "EUR", base_unit: "PC" },
    ],
    zmg_sorder: [
      { sales_order_uuid: "4d470000-0000-4000-8000-000000000201", sales_order_id: "1", customer_id: "1", order_date: "2026-11-02", status: "C", total_amount: "142.30", currency_code: "EUR", notes: "Delivery before noon" },
      { sales_order_uuid: "4d470000-0000-4000-8000-000000000202", sales_order_id: "2", customer_id: "2", order_date: "2026-11-20", status: "N", total_amount: "89.00", currency_code: "EUR" },
    ],
    zmg_sorder_item: [
      { item_uuid: "4d470000-0000-4000-8000-000000000301", sales_order_uuid: "4d470000-0000-4000-8000-000000000201", item_number: "10", product_id: "1", quantity: "4", quantity_unit: "KG", unit_price: "24.90", amount: "99.60", currency_code: "EUR" },
      { item_uuid: "4d470000-0000-4000-8000-000000000302", sales_order_uuid: "4d470000-0000-4000-8000-000000000201", item_number: "20", product_id: "2", quantity: "2", quantity_unit: "PC", unit_price: "18.50", amount: "37.00", currency_code: "EUR" },
      { item_uuid: "4d470000-0000-4000-8000-000000000303", sales_order_uuid: "4d470000-0000-4000-8000-000000000202", item_number: "10", product_id: "3", quantity: "1", quantity_unit: "PC", unit_price: "89.00", amount: "89.00", currency_code: "EUR" },
    ],
  },
  null,
  2,
)}\n`;

/** rapt/config.json: an Overview Page as start page, in the mode of the project. */
const config = (mode: "standard" | "enhanced"): string =>
  `${JSON.stringify(
    {
      mode,
      ui: {
        overview: {
          title: "Sales Management",
          cards: [
            { type: "kpi", entitySet: "SalesOrder", title: "Revenue", subtitle: "Confirmed orders", measure: "TotalAmount", aggregation: "sum", filter: "Status eq 'C'" },
            { type: "kpi", entitySet: "SalesOrder", title: "New Orders", subtitle: "To confirm", aggregation: "count", filter: "Status eq 'N'" },
            { type: "list", entitySet: "SalesOrder", title: "Latest Orders", orderby: "SalesOrderID desc", top: 5 },
            { type: "table", entitySet: "Customer", title: "Customers", top: 5 },
            { type: "table", entitySet: "Product", title: "Products", top: 5 },
          ],
        },
      },
    },
    null,
    2,
  )}\n`;

const FORM_JSON = `${JSON.stringify({ dataProvider: "ZMG_FP_SALESORDER" }, null, 2)}\n`;

/**
 * The layout of the form for the Adobe Document Services: a starting point bound to the XML of
 * the data provider, to redesign in Adobe LiveCycle Designer (its schema: `get_xsd( )`).
 */
const FORM_XDP = `<?xml version="1.0" encoding="UTF-8"?>
<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">
  <template xmlns="http://www.xfa.org/schema/xfa-template/3.3/">
    <subform name="Form" layout="tb" locale="en_US">
      <pageSet>
        <pageArea name="Page" id="Page">
          <contentArea x="20mm" y="20mm" w="170mm" h="257mm"/>
          <medium stock="a4" short="210mm" long="297mm"/>
        </pageArea>
      </pageSet>
      <subform name="SalesOrder" layout="tb" w="170mm">
        <bind match="dataRef" ref="$.SalesOrder"/>
        <draw w="170mm" h="12mm">
          <value><text>Sales Order</text></value>
          <font typeface="Helvetica" size="18pt" weight="bold"/>
        </draw>
        <field name="SalesOrderID" w="170mm" h="7mm" access="readOnly">
          <caption reserve="40mm"><value><text>Order</text></value></caption>
          <ui><textEdit/></ui>
          <bind match="dataRef" ref="$.SalesOrderID"/>
        </field>
        <field name="OrderDate" w="170mm" h="7mm" access="readOnly">
          <caption reserve="40mm"><value><text>Date</text></value></caption>
          <ui><textEdit/></ui>
          <bind match="dataRef" ref="$.OrderDate"/>
        </field>
        <field name="CustomerName" w="170mm" h="7mm" access="readOnly">
          <caption reserve="40mm"><value><text>Customer</text></value></caption>
          <ui><textEdit/></ui>
          <bind match="dataRef" ref="$._Customer.Name"/>
        </field>
        <subform name="Item" layout="lr-tb" w="170mm">
          <occur min="0" max="-1"/>
          <bind match="dataRef" ref="$._Item[*]"/>
          <field name="ItemNumber" w="20mm" h="7mm" access="readOnly"><ui><textEdit/></ui><bind match="dataRef" ref="$.ItemNumber"/></field>
          <field name="ProductID" w="60mm" h="7mm" access="readOnly"><ui><textEdit/></ui><bind match="dataRef" ref="$.ProductID"/></field>
          <field name="Quantity" w="30mm" h="7mm" access="readOnly"><ui><textEdit/></ui><bind match="dataRef" ref="$.Quantity"/></field>
          <field name="Amount" w="40mm" h="7mm" access="readOnly"><ui><textEdit/></ui><bind match="dataRef" ref="$.Amount"/></field>
          <field name="CurrencyCode" w="20mm" h="7mm" access="readOnly"><ui><textEdit/></ui><bind match="dataRef" ref="$.CurrencyCode"/></field>
        </subform>
        <field name="TotalAmount" w="170mm" h="8mm" access="readOnly">
          <caption reserve="130mm"><value><text>Total</text></value></caption>
          <ui><textEdit/></ui>
          <bind match="dataRef" ref="$.TotalAmount"/>
        </field>
      </subform>
    </subform>
  </template>
</xdp:xdp>
`;

/** The layout of the form in the enhanced mode: a template the application renders itself (D145). */
const FORM_HTML = `<html>
<head><title>Sales Order {{SalesOrderID}}</title></head>
<body>
<header align="right">Sales Order {{SalesOrderID}}</header>
<h1>Sales Order {{SalesOrderID}}</h1>
{{#each _Customer}}<p><b>{{Name}}</b><br/>{{Street}}<br/>{{PostalCode}} {{City}}<br/>{{Country}}</p>{{/each}}
<p>Order date: {{OrderDate}}</p>
<table>
  <tr><th width="10%">Item</th><th>Product</th><th align="right">Quantity</th><th align="right">Unit Price</th><th align="right">Amount</th></tr>
  {{#each _Item}}<tr><td>{{ItemNumber}}</td><td>{{ProductID}}</td><td align="right">{{Quantity}} {{QuantityUnit}}</td><td align="right">{{UnitPrice}} {{CurrencyCode}}</td><td align="right">{{Amount}} {{CurrencyCode}}</td></tr>{{/each}}
</table>
<p align="right"><b>Total: {{TotalAmount}} {{CurrencyCode}}</b></p>
{{#if Notes}}<p>{{Notes}}</p>{{/if}}
<footer align="center">Page {{page}} of {{pages}}</footer>
</body>
</html>
`;

const README = `# Sales management

A small sales management application written in RAP (ABAP RESTful Application Programming Model),
created by \`rapt new --template management\` of Open RAP Runtime: customers, products and sales
orders with their items. It runs without an SAP system (\`rapt dev .\`) and imports into an SAP BAIP
ABAP environment with abapGit.

## What it shows

| Feature | Where |
|---|---|
| Three business objects in one service | ZMG_R_Customer, ZMG_R_Product, ZMG_R_SalesOrder (with ZMG_R_SalesOrderItem), service ZMG_UI_SALES |
| Draft (edit, then save or discard) | ZMG_R_SalesOrder: \`with draft\`, draft tables ZMG_D_SORDER and ZMG_D_SORDER_IT for SAP |
| Numbering by number ranges | \`cl_numberrange_runtime\` in the determinations \`set…ID\` on save; intervals in \`rapt/number-ranges.json\` |
| Status with actions and criticality | \`confirmOrder\`, \`cancelOrder\` (instance feature control), \`StatusCriticality\` |
| Amounts in a currency, quantities in a unit | prices of the products, amount of each item, total of the order (determinations) |
| Value helps and texts | customers, products, countries, currencies, units |
| Validations with messages | message class ZMG_SALES |
| Overview Page | \`rapt/config.json\`: revenue, new orders, latest orders, customers, products |
| Print | action \`printOrder\`: the form ZMG_SALES_ORDER (\`forms/\`) with the data of ZMG_FP_SALESORDER, kept in the element Document |
| Export to spreadsheet | the *Export* button of each list |

## Run it

\`\`\`sh
rapt dev .
\`\`\`

Open http://localhost:8080/: the Overview Page, then the lists of sales orders, customers and products.

## Print

The action *Print* of a sales order renders the form \`forms/ZMG_SALES_ORDER\` into a PDF, kept in the
element Document of the order. In standard mode, the layout \`layout.xdp\` is rendered by the SAP Forms
Service by Adobe of the destination ADS (\`DESTINATION_ADS_URL\` and its OAuth 2.0 client); it is a
starting point, to redesign in Adobe LiveCycle Designer with the schema of the data (\`get_xsd( )\` of
the data provider). Without ADS, the action answers with the error of the service.

## On SAP

Pull the repository with abapGit, then:

- create the number range objects ZMG_CUST, ZMG_PROD and ZMG_ORDER (domain of 10 digits) and their
  interval 01, with the app *Manage Number Range Intervals*;
- upload the form layout and the data provider ZMG_FP_SALESORDER in *Maintain Form Templates*;
- publish the service binding ZMG_UI_SALES_O4 and create the Fiori application (an Overview Page and
  List Reports with Object Pages).
`;

const AGENTS = `# AGENTS.md

This project is a sales management application written in SAP RAP (customers, products, sales
orders with their items), in abapGit format, run without an SAP system by Open RAP Runtime
(\`rapt\`). The same sources are imported into SAP with abapGit.

## Commands

\`\`\`sh
rapt check .            # diagnostics: file:line:column: severity CODE message (--json for tools)
rapt dev .              # http://localhost:8080/: the app, rebuilt on every save (--json: events)
rapt generate . <kind> <name> [--from X]   # a new object with the right file names (no kind: list)
rapt abapgit .          # the abapGit XML files the sources lack
rapt agent .            # MCP server (stdio) of rapt for coding agents: check, objects, documentation
\`\`\`

## Rules

- Write ABAP Cloud and CDS as in the ABAP Development Tools; RAP managed.
- Run \`rapt check .\` after every change until there is no error.
- Keep \`rapt/config.json\` in mode \`standard\` when the application must activate on SAP.
- Objects: ZMG_R_Customer, ZMG_R_Product, ZMG_R_SalesOrder and ZMG_R_SalesOrderItem (root views and
  behaviors), ZMG_C_… (projections and UI annotations), ZBP_MG_R_… (behavior pools), ZMG_SALES
  (message class), ZMG_UI_SALES (service), ZMG_FP_SALESORDER (data of the print form).
- \`rapt/\` holds the configuration of Open RAP Runtime (seed data, number ranges, Overview Page);
  \`forms/\` the print form. Neither is imported into SAP. Never edit \`.rapt/\` (build output).
`;

/** The prefix of the template objects, replaced by the prefix of the project. */
const TEMPLATE_PREFIX = "ZMG";

/** The files of the template for a prefix (Z…, at most 4 characters) and a mode. */
export function managementTemplate(prefix: string, mode: "standard" | "enhanced"): { sources: Record<string, string>; project: Record<string, string> } {
  const upper = prefix.toUpperCase();
  const lower = prefix.toLowerCase();
  const short = upper.replace(/^[ZY]/, "");
  const pool = `${lower.charAt(0)}bp_${short === "" ? "" : `${short.toLowerCase()}_`}`;
  const rename = (text: string): string => text.replace(/zbp_mg_/g, pool).replace(/ZBP_MG_/g, pool.toUpperCase()).replace(/ZMG/g, upper).replace(/zmg/g, lower);
  const sources: Record<string, string> = {};
  for (const [file, content] of Object.entries(SOURCES)) {
    sources[rename(file)] = rename(content);
  }
  const project: Record<string, string> = {};
  for (const [file, content] of Object.entries(PROJECT)) {
    project[file] = rename(content);
  }
  project["rapt/config.json"] = config(mode);
  project["AGENTS.md"] = rename(AGENTS);
  const form = `forms/${upper}_SALES_ORDER`;
  project[`${form}/form.json`] = rename(FORM_JSON);
  project[mode === "enhanced" ? `${form}/layout.html` : `${form}/layout.xdp`] = mode === "enhanced" ? FORM_HTML : FORM_XDP;
  project["README.md"] = rename(
    mode === "enhanced"
      ? README.replace(
          /In standard mode, the layout[\s\S]*?Without ADS, the action answers with the error of the service\./,
          "In the enhanced mode of this project, the layout `layout.html` is a template the application renders itself, without ADS; on SAP, the form needs a layout for the Adobe Document Services (`layout.xdp`, designed in Adobe LiveCycle Designer).",
        )
      : README,
  );
  return { sources, project };
}

/** The prefix rules of the template: Z or Y, then up to 3 letters or digits (the 10 characters of the number range objects). */
export function templatePrefixError(prefix: string): string | undefined {
  return /^[ZY][A-Z0-9]{0,3}$/.test(prefix.toUpperCase()) ? undefined : `${prefix}: the prefix of the management template is Z or Y and at most 3 more letters or digits (e.g. ZMG)`;
}

export const MANAGEMENT_DEFAULT_PREFIX = TEMPLATE_PREFIX;
