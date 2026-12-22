"! The behavior pool tested as SAP documents it: the methods of the handler class called directly
"! (the test class is its friend), and the business object through EML.
"! @testing BDEF:ZRT_R_Travel
CLASS ltc_travel DEFINITION FINAL FOR TESTING RISK LEVEL DANGEROUS DURATION SHORT.
  PRIVATE SECTION.
    CLASS-DATA handler TYPE REF TO lhc_travel.

    CLASS-METHODS class_setup.
    METHODS teardown.

    METHODS create_travel
      IMPORTING id            TYPE zrt_r_travel-travelid
                begin_date    TYPE zrt_r_travel-begindate
                end_date      TYPE zrt_r_travel-enddate
      RETURNING VALUE(result) TYPE zrt_r_travel-traveluuid.

    METHODS dates_refused FOR TESTING.
    METHODS dates_accepted FOR TESTING.
    METHODS saved FOR TESTING.
    METHODS save_refused FOR TESTING.
    METHODS rolled_back FOR TESTING.
ENDCLASS.

CLASS ltc_travel IMPLEMENTATION.
  METHOD class_setup.
    CREATE OBJECT handler FOR TESTING.
  ENDMETHOD.

  METHOD teardown.
    ROLLBACK ENTITIES.
  ENDMETHOD.

  METHOD create_travel.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        CREATE FIELDS ( TravelID AgencyID CustomerID BeginDate EndDate CurrencyCode )
        WITH VALUE #( ( %cid         = 'T1'
                        TravelID     = id
                        AgencyID     = '070001'
                        CustomerID   = '000001'
                        BeginDate    = begin_date
                        EndDate      = end_date
                        CurrencyCode = 'EUR' ) )
      MAPPED DATA(mapped)
      FAILED DATA(failed).
    cl_abap_unit_assert=>assert_initial( act = failed msg = 'the travel is created' ).
    result = mapped-travel[ 1 ]-TravelUUID.
  ENDMETHOD.

  METHOD dates_refused.
    DATA failed   TYPE RESPONSE FOR FAILED LATE zrt_r_travel.
    DATA reported TYPE RESPONSE FOR REPORTED LATE zrt_r_travel.
    DATA(uuid) = create_travel( id = '99999911' begin_date = '20300110' end_date = '20300101' ).

    handler->validateDates( EXPORTING keys     = VALUE #( ( TravelUUID = uuid ) )
                            CHANGING  failed   = failed
                                      reported = reported ).

    cl_abap_unit_assert=>assert_equals( act = lines( failed-travel ) exp = 1 ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-TravelUUID exp = uuid ).
    cl_abap_unit_assert=>assert_equals( act = reported-travel[ 1 ]-%msg->if_message~get_text( )
                                        exp = `End date must not be before begin date` ).
  ENDMETHOD.

  METHOD dates_accepted.
    DATA failed   TYPE RESPONSE FOR FAILED LATE zrt_r_travel.
    DATA reported TYPE RESPONSE FOR REPORTED LATE zrt_r_travel.
    DATA(uuid) = create_travel( id = '99999912' begin_date = '20300101' end_date = '20300110' ).

    handler->validateDates( EXPORTING keys     = VALUE #( ( TravelUUID = uuid ) )
                            CHANGING  failed   = failed
                                      reported = reported ).

    cl_abap_unit_assert=>assert_initial( failed ).
    cl_abap_unit_assert=>assert_initial( reported ).
  ENDMETHOD.

  METHOD saved.
    DATA(uuid) = create_travel( id = '99999913' begin_date = '20300101' end_date = '20300110' ).
    COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(failed) REPORTED DATA(reported).

    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_initial( failed ).
    SELECT SINGLE FROM zrt_travel FIELDS overall_status WHERE travel_uuid = @uuid INTO @DATA(status).
    cl_abap_unit_assert=>assert_equals( act = status exp = 'O' msg = 'the determination set the status' ).

    " a second LUW in the same test: the travel is deleted, SAP keeps what a test commits
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel DELETE FROM VALUE #( ( TravelUUID = uuid ) )
      FAILED DATA(delete_failed).
    cl_abap_unit_assert=>assert_initial( delete_failed ).
    COMMIT ENTITIES.
    cl_abap_unit_assert=>assert_subrc( ).
    SELECT COUNT( * ) FROM zrt_travel WHERE travel_uuid = @uuid INTO @DATA(count).
    cl_abap_unit_assert=>assert_equals( act = count exp = 0 ).
  ENDMETHOD.

  METHOD save_refused.
    DATA(uuid) = create_travel( id = '99999914' begin_date = '20300110' end_date = '20300101' ).
    COMMIT ENTITIES RESPONSE OF zrt_r_travel FAILED DATA(failed) REPORTED DATA(reported).

    cl_abap_unit_assert=>assert_subrc( exp = 4 msg = 'validateDates refuses the travel' ).
    cl_abap_unit_assert=>assert_equals( act = failed-travel[ 1 ]-TravelUUID exp = uuid ).
    cl_abap_unit_assert=>assert_not_initial( reported-travel ).
  ENDMETHOD.

  METHOD rolled_back.
    DATA(uuid) = create_travel( id = '99999915' begin_date = '20300101' end_date = '20300110' ).
    ROLLBACK ENTITIES.

    READ ENTITIES OF zrt_r_travel
      ENTITY Travel FIELDS ( TravelID ) WITH VALUE #( ( TravelUUID = uuid ) )
      RESULT DATA(travels).
    cl_abap_unit_assert=>assert_initial( act = travels msg = 'ROLLBACK ENTITIES empties the transactional buffer' ).
  ENDMETHOD.
ENDCLASS.
