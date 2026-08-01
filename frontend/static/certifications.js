let certifications = [];

let trainingSessions = [];

let drivers = {};

let certificationMap = {};





async function load(){


    if(!API.requireAuth())
        return;



    await SiteHeader.mount({

        active:"certifications"

    });




    try{


        const [

            certData,

            trainingData,

            driverData,

            certList


        ] = await Promise.all([



            API.get("/api/driver-certifications"),


            API.get("/api/training-sessions"),


            API.get("/api/drivers"),


            API.get("/api/certifications")



        ]);





        certifications = certData;

        trainingSessions = trainingData;





        driverData.forEach(d=>{


            drivers[d.DriverId] = d.FullName;


        });





        certList.forEach(c=>{


            certificationMap[c.CertificationId] =
            c.CertificationName;


        });





        renderCertificates();


        renderTraining();


        wireSearch();



    }


    catch(err){


        console.error(err);


    }



}









function renderCertificates(){



    const keyword =

    document.getElementById("search")
    ?.value
    .toLowerCase()
    ||
    "";






    document.getElementById("certRows").innerHTML =



    certifications

    .filter(c=>{


        return (

            drivers[c.DriverId] || ""

        )
        .toLowerCase()
        .includes(keyword);


    })



    .map(c=>{



        const expireDate =
        new Date(c.ExpiryDate);



        const today =
        new Date();




        const diff =

        (
            expireDate - today
        )

        /
        (
            1000 *
            60 *
            60 *
            24
        );





        const isExpireSoon =
        diff <= 30;





        const statusText =

        isExpireSoon

        ?

        "Expiring soon"

        :

        "Valid";





        const statusClass =

        isExpireSoon

        ?

        "status-expire"

        :

        "status-valid";






        return `


        <tr>


        <td>

        ${

        UI.escapeHtml(
            drivers[c.DriverId] || "-"
        )

        }

        </td>





        <td>

        ${

        UI.escapeHtml(
            certificationMap[c.CertificationId] || "-"
        )

        }

        </td>





        <td>

        ${c.IssueDate}

        </td>





        <td>

        ${c.ExpiryDate}

        </td>





        <td>


        <span class="status ${statusClass}">

        ${statusText}

        </span>


        </td>



        </tr>


        `;



    })

    .join("");



}









function renderTraining(){



    document.getElementById(
        "trainingRows"
    )

    .innerHTML =




    trainingSessions.map(t=>{



        const statusClass =

        t.SessionStatus === "Completed"

        ?

        "completed"

        :

        "scheduled";





        return `


        <div class="training-row">


        <span>

        ${

        UI.escapeHtml(
            drivers[t.DriverId] || "-"
        )

        }

        </span>





        <span>

        ${t.SessionType}

        </span>





        <span>

        ${t.Reason}

        </span>





        <span>

        ${t.ScheduledDate}

        </span>





        <span class="training-status ${statusClass}">

        ${t.SessionStatus}

        </span>



        </div>


        `;



    })

    .join("");



}









function wireSearch(){



    const search =

    document.getElementById("search");




    if(search){


        search.addEventListener(

            "input",

            renderCertificates

        );


    }



}







load();