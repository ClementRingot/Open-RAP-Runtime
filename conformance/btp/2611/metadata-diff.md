# `$metadata` of the Travel fixture (draft, trial) and SAP BAIP 2611

Written by `rapt conformance compare` (D90): the facts of the `$metadata` of SAP BAIP and of Open RAP
Runtime on normalized names (aliases of the vocabularies, namespace of the service, suffix).

| | Structure | Annotations |
|---|---|---|
| Same | 314 | |
| Only on SAP BAIP | 1 | 75 |
| Only in Open RAP Runtime | 20 | 39 |
| Different | 4 | 2 |

## Structure

### `self.BookingType/_Travel`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| ReferentialConstraint | `TravelUUID=TravelUUID` | `IsActiveEntity=IsActiveEntity,TravelUUID=TravelUUID` |

### `self.BookingType/DraftUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.Guid` |

### `self.BookingType/FlightPrice`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | `Type=Edm.Decimal Nullable=false Precision=16 Scale=variable` | `Type=Edm.Decimal Nullable=false Precision=16 Scale=2` |

### `self.Container/I_Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| EntitySet | — | `self.I_CurrencyType` |
| NavigationPropertyBinding _Text | — | `I_CurrencyText` |

### `self.Container/I_CurrencyText`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| EntitySet | — | `self.I_CurrencyTextType` |

### `self.Container/I_DraftAdministrativeUserVH`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| EntitySet | — | `self.I_DraftAdministrativeUserVHType` |

### `self.copyTravel(self.TravelType)/ResultIsActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Parameter | `Type=Edm.Boolean Nullable=false` | — |

### `self.I_CurrencyTextType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Key | — | `Language,Currency` |

### `self.I_CurrencyTextType/Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=5` |

### `self.I_CurrencyTextType/CurrencyName`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=40` |

### `self.I_CurrencyTextType/CurrencyShortName`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=15` |

### `self.I_CurrencyTextType/Language`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=1` |

### `self.I_CurrencyType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Key | — | `Currency` |

### `self.I_CurrencyType/_Text`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| NavigationProperty | — | `Type=Collection(self.I_CurrencyTextType)` |

### `self.I_CurrencyType/AlternativeCurrencyKey`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=3` |

### `self.I_CurrencyType/Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=5` |

### `self.I_CurrencyType/CurrencyISOCode`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=3` |

### `self.I_CurrencyType/Decimals`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.Byte Nullable=false` |

### `self.I_DraftAdministrativeUserVHType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Key | — | `UserID` |

### `self.I_DraftAdministrativeUserVHType/UserDescription`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=80` |

### `self.I_DraftAdministrativeUserVHType/UserID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.String Nullable=false MaxLength=12` |

### `self.TravelType/BookingFee`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | `Type=Edm.Decimal Nullable=false Precision=16 Scale=variable` | `Type=Edm.Decimal Nullable=false Precision=16 Scale=2` |

### `self.TravelType/DraftUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | — | `Type=Edm.Guid` |

### `self.TravelType/TotalPrice`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| Property | `Type=Edm.Decimal Nullable=false Precision=16 Scale=variable` | `Type=Edm.Decimal Nullable=false Precision=16 Scale=2` |

## Annotations

### `self.BookingType/BookingUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=UUID` | — |
| @Common.QuickInfo | `String=16 Byte UUID in 16 Bytes (Raw Format)` | — |

### `self.BookingType/DraftUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Draft` |
| @Core.Computed | — | `` |
| @UI.Hidden | — | `` |

### `self.BookingType/HasActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Has active document` | — |

### `self.BookingType/HasDraftEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Has draft document` | — |

### `self.BookingType/IsActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Is active document` | — |

### `self.BookingType/LocalLastChangedAt`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_LOCINST_LASTCHANGE_TSTMPL` | — |
| @Common.Heading | `String=L Chngd On` | — |
| @Common.Label | `String=Changed On (Local)` | — |
| @Common.QuickInfo | `String=Local Instance Last Change Date Time` | — |

### `self.BookingType/TravelUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=UUID` | — |
| @Common.QuickInfo | `String=16 Byte UUID in 16 Bytes (Raw Format)` | — |

### `self.Container`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Capabilities.AsynchronousRequestsSupported | `` | — |
| @Capabilities.KeyAsSegmentSupported | `` | — |
| @Capabilities.SupportedFormats | `Collection(String("application/json"), String("application/pdf"))` | — |
| @CodeList.CurrencyCodes | `Record(CollectionPath: String=Currencies, Url: String=../../../../default/iwbep/common/0001/$metadata)` | — |
| @Common.ApplyMultiUnitBehaviorForSortingAndFiltering | `Bool=true` | — |
| @PDF.Features | `Record(ArchiveFormat: Bool=true, Border: Bool=true, CoverPage: Bool=true, DocumentDescriptionCollection: String=MyDocumentDescriptions, DocumentDescriptionReference: String=../../../../default/iwbep/common/0001/$metadata, FitToPage: Bool=true, FontName: Bool=true, FontSize: Bool=true, HeaderFooter: Bool=true, IANATimezoneFormat: Bool=true, Margin: Bool=true, Padding: Bool=true, ResultSizeDefault: Int=20000, ResultSizeMaximum: Int=20000, Signature: Bool=true, TextDirectionLayout: Bool=true, Treeview: Bool=true, UploadToFileShare: Bool=true)` | — |
| @Support.TechnicalInfoLinks | `Record(FunctionImport: String=GetTechnicalInfoLinks, Url: String=../../../../default/iwbep/common/0001/$metadata)` | — |

### `self.Container/I_Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Capabilities.DeleteRestrictions | — | `Record(Deletable: Bool=false)` |
| @Capabilities.InsertRestrictions | — | `Record(Insertable: Bool=false)` |
| @Capabilities.NavigationRestrictions | — | `Record(RestrictedProperties: Collection(Record(InsertRestrictions: Record(Insertable: Bool=false), NavigationProperty: NavigationPropertyPath=_Text)))` |
| @Capabilities.SearchRestrictions | — | `Record(SearchSyntax: String=https://url.sap/odata-search, Searchable: Bool=true, UnsupportedExpressions: EnumMember=Capabilities.SearchExpressions/AND Capabilities.SearchExpressions/NOT Capabilities.SearchExpressions/group)` |
| @Capabilities.UpdateRestrictions | — | `Record(QueryOptions: Record(SelectSupported: Bool=true), Updatable: Bool=false)` |

### `self.Container/I_CurrencyText`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Capabilities.DeleteRestrictions | — | `Record(Deletable: Bool=false)` |
| @Capabilities.InsertRestrictions | — | `Record(Insertable: Bool=false)` |
| @Capabilities.SearchRestrictions | — | `Record(SearchSyntax: String=https://url.sap/odata-search, Searchable: Bool=true, UnsupportedExpressions: EnumMember=Capabilities.SearchExpressions/AND Capabilities.SearchExpressions/NOT Capabilities.SearchExpressions/group)` |
| @Capabilities.UpdateRestrictions | — | `Record(QueryOptions: Record(SelectSupported: Bool=true), Updatable: Bool=false)` |

### `self.Container/I_DraftAdministrativeData`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Capabilities.SearchRestrictions | `Record(SearchSyntax: String=https://url.sap/odata-search, Searchable: Bool=true, UnsupportedExpressions: EnumMember=Capabilities.SearchExpressions/AND Capabilities.SearchExpressions/NOT Capabilities.SearchExpressions/group)` | `Record(Searchable: Bool=false)` |

### `self.Container/I_DraftAdministrativeUserVH`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Capabilities.DeleteRestrictions | — | `Record(Deletable: Bool=false)` |
| @Capabilities.InsertRestrictions | — | `Record(Insertable: Bool=false)` |
| @Capabilities.SearchRestrictions | — | `Record(Searchable: Bool=false)` |
| @Capabilities.UpdateRestrictions | — | `Record(QueryOptions: Record(SelectSupported: Bool=true), Updatable: Bool=false)` |

### `self.copyTravel(self.TravelType)/ResultIsActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | `String=Result is active` | — |
| @Common.QuickInfo | `String=Draft - Indicator - Is active document` | — |

### `self.Edit(self.TravelType)/PreserveChanges`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |
| @Common.Label | `String=TRUE` | — |
| @Common.QuickInfo | `String=Data element for domain BOOLE: TRUE (='X') and FALSE (=' ')` | — |

### `self.EntityControl/Deletable`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Method Control` | — |
| @Common.Label | `String=Dyn. Method Control` | — |
| @Common.QuickInfo | `String=Dynamic Method Property` | — |

### `self.EntityControl/Updatable`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Method Control` | — |
| @Common.Label | `String=Dyn. Method Control` | — |
| @Common.QuickInfo | `String=Dynamic Method Property` | — |

### `self.I_CurrencyTextType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Currency - Text` |

### `self.I_CurrencyTextType/Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsCurrency | — | `` |
| @Common.Label | — | `String=Currency` |

### `self.I_CurrencyTextType/CurrencyName`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Description` |

### `self.I_CurrencyTextType/CurrencyShortName`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Short Text` |

### `self.I_CurrencyTextType/Language`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Language` |

### `self.I_CurrencyType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Currency` |

### `self.I_CurrencyType/AlternativeCurrencyKey`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsDigitSequence | — | `` |
| @Common.Label | — | `String=Alternative Key` |

### `self.I_CurrencyType/Currency`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsCurrency | — | `` |
| @Common.Label | — | `String=Currency` |

### `self.I_CurrencyType/CurrencyISOCode`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=ISO Code` |

### `self.I_CurrencyType/Decimals`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Decimals` |

### `self.I_DraftAdministrativeDataType/CreatedByUser`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |
| @Common.ValueList | — | `Record(CollectionPath: String=I_DraftAdministrativeUserVH, Label: String=Draft User, Parameters: Collection(Record(LocalDataProperty: PropertyPath=CreatedByUser, Type=Common.ValueListParameterInOut, ValueListProperty: String=UserID), Record(Type=Common.ValueListParameterDisplayOnly, ValueListProperty: String=UserDescription)), SearchSupported: Bool=false)` |
| @Common.ValueListReferences | `Collection(String("../../../../srvd_f4/sap/i_draftadministrativeuservh/0001;ps='srvd-zrt_ui_travel-0001';va='self.et-i_draftadministrativedata.createdbyuser'/$metadata"))` | — |

### `self.I_DraftAdministrativeDataType/DraftAccessType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |

### `self.I_DraftAdministrativeDataType/DraftEntityType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |

### `self.I_DraftAdministrativeDataType/InProcessByUser`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |

### `self.I_DraftAdministrativeDataType/LastChangedByUser`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.IsUpperCase | `` | — |
| @Common.ValueList | — | `Record(CollectionPath: String=I_DraftAdministrativeUserVH, Label: String=Draft User, Parameters: Collection(Record(LocalDataProperty: PropertyPath=LastChangedByUser, Type=Common.ValueListParameterInOut, ValueListProperty: String=UserID), Record(Type=Common.ValueListParameterDisplayOnly, ValueListProperty: String=UserDescription)), SearchSupported: Bool=false)` |
| @Common.ValueListReferences | `Collection(String("../../../../srvd_f4/sap/i_draftadministrativeuservh/0001;ps='srvd-zrt_ui_travel-0001';va='self.et-i_draftadministrativedata.lastchangedbyuser'/$metadata"))` | — |

### `self.I_DraftAdministrativeUserVHType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Draft User` |

### `self.I_DraftAdministrativeUserVHType/UserDescription`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=User Name` |

### `self.I_DraftAdministrativeUserVHType/UserID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=User` |
| @Common.Text | — | `Path=UserDescription` |

### `self.TravelCbAControl/_Booking`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Create by Association Control` | — |
| @Common.Label | `String=Dynamic CbA-Control` | — |
| @Common.QuickInfo | `String=Dynamic Create via Association Control Property` | — |

### `self.TravelOperationControl/acceptTravel`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Action Control` | — |
| @Common.Label | `String=Dyn. Action Control` | — |
| @Common.QuickInfo | `String=Dynamic Action Property` | — |

### `self.TravelOperationControl/copyTravel`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Action Control` | — |
| @Common.Label | `String=Dyn. Action Control` | — |
| @Common.QuickInfo | `String=Dynamic Action Property` | — |

### `self.TravelOperationControl/deductDiscount`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Action Control` | — |
| @Common.Label | `String=Dyn. Action Control` | — |
| @Common.QuickInfo | `String=Dynamic Action Property` | — |

### `self.TravelOperationControl/Edit`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=Dynamic Action Control` | — |
| @Common.Label | `String=Dyn. Action Control` | — |
| @Common.QuickInfo | `String=Dynamic Action Property` | — |

### `self.TravelType`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @UI.Identification | `Collection(Record(Type=UI.DataField, Value: Path=TravelID), Record(Type=UI.DataField, Value: Path=AgencyID), Record(Type=UI.DataField, Value: Path=CustomerID), Record(Type=UI.DataField, Value: Path=Description), Record(Type=UI.DataField, Value: Path=OverallStatus), Record(Action: String=self.copyTravel(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Copy Travel, Type=UI.DataFieldForAction), Record(Action: String=self.deductDiscount(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Deduct Discount, Type=UI.DataFieldForAction), Record(Action: String=self.acceptTravel(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Accept Travel, Type=UI.DataFieldForAction))` | `Collection(Record(Type=UI.DataField, Value: Path=TravelID), Record(Type=UI.DataField, Value: Path=AgencyID), Record(Type=UI.DataField, Value: Path=CustomerID), Record(Type=UI.DataField, Value: Path=Description), Record(Type=UI.DataField, Value: Path=OverallStatus), Record(Action: String=self.acceptTravel(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Accept Travel, Type=UI.DataFieldForAction), Record(Action: String=self.deductDiscount(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Deduct Discount, Type=UI.DataFieldForAction), Record(Action: String=self.copyTravel(self.TravelType), InvocationGrouping: EnumMember=UI.OperationGroupingType/Isolated, Label: String=Copy Travel, Type=UI.DataFieldForAction))` |

### `self.TravelType/CreatedAt`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_CREATION_TSTMPL` | — |
| @Common.Heading | `String=Created On` | — |
| @Common.QuickInfo | `String=Creation Date Time` | — |

### `self.TravelType/CreatedBy`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_CREATION_USER` | — |
| @Common.Heading | `String=Created By` | — |
| @Common.IsUpperCase | `` | — |
| @Common.QuickInfo | `String=Created By User` | — |

### `self.TravelType/CurrencyCode`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.ValueList | — | `Record(CollectionPath: String=I_Currency, Label: String=Currency, Parameters: Collection(Record(LocalDataProperty: PropertyPath=CurrencyCode, Type=Common.ValueListParameterInOut, ValueListProperty: String=Currency), Record(Type=Common.ValueListParameterDisplayOnly, ValueListProperty: String=Decimals), Record(Type=Common.ValueListParameterDisplayOnly, ValueListProperty: String=CurrencyISOCode), Record(Type=Common.ValueListParameterDisplayOnly, ValueListProperty: String=AlternativeCurrencyKey)), SearchSupported: Bool=true)` |
| @Common.ValueListReferences | `Collection(String("../../../../srvd_f4/sap/i_currency/0001;ps='srvd-zrt_ui_travel-0001';va='self.et-zrt_c_travel.currencycode'/$metadata"))` | — |

### `self.TravelType/DraftUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Label | — | `String=Draft` |
| @Core.Computed | — | `` |
| @UI.Hidden | — | `` |

### `self.TravelType/HasActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Has active document` | — |

### `self.TravelType/HasDraftEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Has draft document` | — |

### `self.TravelType/IsActiveEntity`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.QuickInfo | `String=Draft - Indicator - Is active document` | — |

### `self.TravelType/LastChangedAt`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_LASTCHANGE_TSTMPL` | — |
| @Common.Heading | `String=Changed On` | — |
| @Common.QuickInfo | `String=Last Change Date Time` | — |

### `self.TravelType/LastChangedBy`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_LASTCHANGE_USER` | — |
| @Common.Heading | `String=Changed By` | — |
| @Common.IsUpperCase | `` | — |
| @Common.QuickInfo | `String=Last Changed By User` | — |

### `self.TravelType/LocalLastChangedAt`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.DocumentationRef | `String=urn:sap-com:documentation:key?=type=DE&id=ABP_LOCINST_LASTCHANGE_TSTMPL` | — |
| @Common.Heading | `String=L Chngd On` | — |
| @Common.Label | `String=Changed On (Local)` | — |
| @Common.QuickInfo | `String=Local Instance Last Change Date Time` | — |

### `self.TravelType/TravelUUID`

| | SAP BAIP | Open RAP Runtime |
|---|---|---|
| @Common.Heading | `String=UUID` | — |
| @Common.QuickInfo | `String=16 Byte UUID in 16 Bytes (Raw Format)` | — |
